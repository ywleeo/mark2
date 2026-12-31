import { save, message } from '@tauri-apps/plugin-dialog';
import { invoke } from '@tauri-apps/api/core';
import { writeTextFile } from '@tauri-apps/plugin-fs';
import { desktopDir, join, tempDir } from '@tauri-apps/api/path';
import {
    buildDefaultScreenshotPath,
    captureViewContent,
    collectContentForPdf,
    formatTimestampForFilename,
} from '../utils/exportUtils.js';
import { captureScreenshot } from '../api/native.js';
import { t } from '../i18n/index.js';

// 生成快照无法中途终止。准备期间取消会丢弃结果，保证不写文件、不唤起打印。
function beginExport(status, message) {
    let cancelled = false;
    const task = status?.beginTask?.('export', message, () => {
        cancelled = true;
        task.finish();
    });
    return {
        get cancelled() { return cancelled; },
        committing: () => task?.committing(),
        finish: () => task?.finish(),
    };
}

export async function exportCurrentViewToImage({ statusBarController }) {
    let job;
    try {
        const defaultPath = await buildDefaultScreenshotPath();
        const targetPath = await save({
            title: '保存截图',
            filters: [
                {
                    name: 'PNG 图片',
                    extensions: ['png'],
                },
            ],
            defaultPath,
        });

        if (!targetPath) {
            return;
        }

        job = beginExport(statusBarController, t('corner.exporting', { format: 'PNG' }));
        const dataUrl = await captureViewContent();
        if (job.cancelled) return;
        job.committing();
        await captureScreenshot(targetPath, dataUrl);

        statusBarController?.showProgress?.(t('corner.exported', { format: 'PNG' }), { state: 'success' });
    } catch (error) {
        if (job?.cancelled) return;
        console.error('生成截图失败', error);
        const reason = error?.message || String(error);
        await message('生成截图失败: ' + reason, {
            title: '截图失败',
            kind: 'error',
        });
    } finally {
        job?.finish();
    }
}

export async function exportCurrentViewToMobileImage({ statusBarController }) {
    let job;
    try {
        const timestamp = formatTimestampForFilename(new Date());
        const fileName = `Mark2-Mobile-${timestamp}.png`;
        let defaultPath = fileName;
        try {
            const desktop = await desktopDir();
            if (desktop) defaultPath = await join(desktop, fileName);
        } catch (_) {}

        const targetPath = await save({
            title: '保存手机图片',
            filters: [{ name: 'PNG 图片', extensions: ['png'] }],
            defaultPath,
        });
        if (!targetPath) return;

        job = beginExport(statusBarController, t('corner.exporting', { format: 'PNG' }));
        const dataUrl = await captureViewContent({ mobile: true });
        if (job.cancelled) return;
        job.committing();
        await captureScreenshot(targetPath, dataUrl);

        statusBarController?.showProgress?.(t('corner.exported', { format: 'PNG' }), { state: 'success' });
    } catch (error) {
        if (job?.cancelled) return;
        console.error('生成手机图片失败', error);
        await message('生成手机图片失败: ' + (error?.message || String(error)), {
            title: '导出失败',
            kind: 'error',
        });
    } finally {
        job?.finish();
    }
}

export async function exportCurrentViewToPdf({ activeViewMode, statusBarController }) {
    const job = beginExport(statusBarController, t('corner.printing'));
    try {

        const { htmlContent, cssContent, htmlAttributes } = await collectContentForPdf(
            activeViewMode,
            { pageFormat: 'a4' }
        );

        if (job.cancelled) return;
        // 构建完整的 HTML 文档
        const attrString = Object.entries(htmlAttributes || {})
            .map(([key, value]) => `${key}="${value}"`)
            .join(' ');

        const fullHtml = `<!DOCTYPE html>
<html ${attrString}>
<head>
    <meta charset="UTF-8">
    <title>Mark2 PDF Export</title>
    <style>${cssContent}</style>
    <script>
        window.onload = function() {
            setTimeout(function() {
                window.print();
            }, 800);
        };
    </script>
</head>
<body>
    ${htmlContent}
</body>
</html>`;

        // 保存为临时 HTML 文件
        const tempDirPath = await tempDir();
        const timestamp = Date.now();
        const tempFileName = `mark2-print-${timestamp}.html`;
        const tempFilePath = await join(tempDirPath, tempFileName);

        if (job.cancelled) return;
        job.committing();
        await writeTextFile(tempFilePath, fullHtml);

        // 用系统浏览器打开临时文件
        await invoke('open_path_in_browser', { path: tempFilePath });

    } catch (error) {
        if (job?.cancelled) return;
        console.error('准备打印失败', error);
        await message('准备打印失败: ' + (error?.message || String(error)), {
            title: '打印失败',
            kind: 'error',
        });
    } finally {
        job.finish();
    }
}
