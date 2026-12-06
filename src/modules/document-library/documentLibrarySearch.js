/** Editorial 侧栏的磁盘正文搜索，只保留当前查询命中的文档路径。 */
import { getPathIdentityKey } from '../../utils/pathUtils.js';

const SEARCH_CONCURRENCY = 3;

/** 并发读取有限数量的文档，单个文件不可读时继续搜索其余文档。 */
export async function findDocumentBodyMatches(paths, needle, readContent, signal) {
    const matches = new Set();
    const remaining = paths.values();

    /** 共享迭代器分配文件，查询取消后停止安排读取。 */
    const scan = async () => {
        while (!signal.aborted) {
            const { value: path, done } = remaining.next();
            if (done) return;
            try {
                const content = await readContent(path);
                if (!signal.aborted && content.toLocaleLowerCase().includes(needle)) {
                    matches.add(getPathIdentityKey(path));
                }
            } catch {
                // 文件可能已移动或不可读，它仍可通过标题与路径匹配。
            }
        }
    };

    await Promise.all(Array.from({ length: Math.min(paths.length, SEARCH_CONCURRENCY) }, scan));
    return matches;
}
