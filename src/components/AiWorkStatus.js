/** 创建续写、改写和灵感共用的单行状态胶囊。 */
export function createAiWorkStatus(message, { activity = 'working', inline = false } = {}) {
    const status = document.createElement('span');
    status.className = inline ? 'ai-work-status ai-work-status--inline' : 'ai-work-status';
    status.setAttribute('role', 'status');
    const label = document.createElement('span');
    label.className = 'ai-work-status__label';
    status.appendChild(label);
    updateAiWorkStatus(status, activity, message);
    return status;
}

/** 更新文案和活动状态，保留同一个节点用于读屏和动画。 */
export function updateAiWorkStatus(status, activity, message) {
    status.dataset.activity = activity;
    const label = status.querySelector('.ai-work-status__label');
    label.textContent = message;
    label.title = message;
}
