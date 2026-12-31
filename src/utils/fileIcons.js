import { fileTypeIcon } from '../icons/uiIcons.js';
import {
    detectLanguageForPath,
    getViewModeForPath,
    isAudioFilePath,
    isCsvFilePath,
    isVideoFilePath,
} from './fileTypeUtils.js';

const LANGUAGE_BADGE_MAP = new Map([
    ['javascript', 'JS'],
    ['typescript', 'TS'],
    ['json', 'JSON'],
    ['yaml', 'YML'],
    ['ini', 'INI'],
    ['env', 'ENV'],
    ['html', 'HTML'],
    ['xml', 'XML'],
    ['css', 'CSS'],
    ['scss', 'SC'],
    ['less', 'LS'],
    ['python', 'PY'],
    ['go', 'GO'],
    ['rust', 'RS'],
    ['java', 'JV'],
    ['kotlin', 'KT'],
    ['swift', 'SW'],
    ['ruby', 'RB'],
    ['php', 'PHP'],
    ['csharp', 'C#'],
    ['cpp', 'C++'],
    ['c', 'C'],
    ['objective-c', 'OC'],
    ['sql', 'SQL'],
    ['shell', 'SH'],
    ['powershell', 'PS'],
    ['dockerfile', 'DKR'],
    ['diff', 'DF'],
    ['plaintext', 'TXT'],
    ['csv', 'CSV'],
    ['markdown', 'MD'],
]);

/**
 * 规范化图标徽标长度，避免小尺寸图标里文字拥挤。
 * @param {string} badge - 原始徽标文本
 * @returns {string} 适合小图标显示的徽标文本
 */
function normalizeBadge(badge) {
    const normalized = String(badge || '').trim().toUpperCase();
    if (normalized.length <= 3) {
        return normalized;
    }
    return normalized.slice(0, 3);
}

function getFileIconMeta(filePath) {
    const viewMode = getViewModeForPath(filePath);

    if (viewMode === 'markdown') {
        return { kind: 'markdown', badge: 'MD' };
    }
    if (viewMode === 'image') {
        return { kind: 'image', badge: 'IMG' };
    }
    if (viewMode === 'spreadsheet') {
        return { kind: 'spreadsheet', badge: isCsvFilePath(filePath) ? 'CSV' : 'XLS' };
    }
    if (viewMode === 'pdf') {
        return { kind: 'pdf', badge: 'PDF' };
    }
    if (viewMode === 'media') {
        if (isAudioFilePath(filePath)) {
            return { kind: 'audio', badge: 'AUD' };
        }
        if (isVideoFilePath(filePath)) {
            return { kind: 'video', badge: 'VID' };
        }
    }

    const language = detectLanguageForPath(filePath);
    return {
        kind: language || 'code',
        badge: normalizeBadge(LANGUAGE_BADGE_MAP.get(language) || 'CODE'),
    };
}

export function getFileIconSvg(filePath, options) {
    const { kind, badge } = getFileIconMeta(filePath);
    return fileTypeIcon(kind, badge, options);
}
