// Each exhibit carries subject words and a drawing family. The selector takes only parsed Markdown.
const exhibits = [
    [
        '藏书',
        '天轨',
        '阅读 读书 看书 读完 忘 记住 记忆 文学 书评 历史 复习 诗歌 课程 教育 课堂 故事 library memory learning reading book history literature school poem',
    ],
    [
        '浑天仪',
        '天轨',
        '行星 宇宙 天文 星系 地球 恒星 物理 量子 星空 星云 太空 光速 行星 天体 引力 orbit star galaxy planet space universe astronomy gravity physics',
    ],
    [
        '显微镜',
        '刻度',
        '医学 医疗 生命 科学 细胞 基因 药物 实验 研究 分子 健康 化学 临床 观察 蛋白 science cell research experiment health biology medicine molecular medical gene',
    ],
    [
        '钟表机芯',
        '刻度',
        '机械 系统 服务 机制 架构 工程 流程 运行 部署 自动化 工业 维修 故障 调试 性能 接口 状态机 芯片 software system machine automation engineering mechanism hardware process server api pipeline',
    ],
    [
        '木兰',
        '枝叶',
        '花园 心情 情绪 春天 植物 生活 爱情 人生 关系 情感 陪伴 朋友 成长 共情 家庭 心理 日记 随笔 温暖 季节 树木 花朵 feelings emotion spring psychology diary love family flower plant garden personal friendship nature',
    ],
    [
        '打字机',
        '刻度',
        '编辑 文档 写作 论文 写字 编程 开发 项目 代码 源码 工具 桌面 应用 软件 安装 应用程序 版本 出版 小说 创作 writing write code editor programming install project documentation markdown github release software typewriter',
    ],
    [
        '多面体',
        '几何',
        '几何 矩阵 数学 模型 算法 推导 代数 方程 数据 向量 线性 参数 公式 回归 概率 分布 统计 定理 证明 似然 函数 拟合 math statistics probability equation geometry algorithm algebra model regression matrix data parameter theorem',
    ],
    [
        '热气球',
        '天轨',
        '旅行 旅程 旅游 游记 自由 天空 梦想 冒险 飞行 想象 云层 气象 航空 远方 探险 travel adventure dream flight balloon cloud sky journey',
    ],
    [
        '鹦鹉螺',
        '枝叶',
        '海洋 海浪 自然 海水 河流 螺旋 沙滩 海岸 水下 潮汐 进化 生态 生物 潜水 海底 ocean sea spiral river coast shell evolution ecology marine water underwater',
    ],
    [
        '天平',
        '几何',
        '法律 价格 预算 金融 财务 经济 成本 交易 商业 支付 收入 投资 市场 风险 财政 货币 会计 订单 合同 权利 伦理 平衡 决策 business law balance price finance risk money trade commerce payment budget economy cost',
    ],
    [
        '罗盘',
        '天轨',
        '方向 规划 地图 计划 策略 路线 路径 目标 导航 城市 行程 地理 战略 选择 指南 攻略 管理 复盘 职业 工作 未来 plan map roadmap path career strategy guide geography navigation route city direction',
    ],
    [
        '留声机',
        '枝叶',
        '音乐 艺术 声音 唱片 电影 节奏 歌曲 听觉 音频 乐器 录音 演奏 旋律 影像 媒体 影视 播客 设计 色彩 music art voice audio sound film cinema design visual video podcast melody',
    ],
];
const actors = [
    ['仰望', '为什么 世界 原理 思想 理解 原因 现象 天空 认识 星空 why world sky understand'],
    [
        '前行',
        '流程 计划 步骤 方案 旅程 过渡 运行 上手 改造 导航 开始 实现 项目 how process step plan route guide start',
    ],
    [
        '阅读',
        '读书 阅读 笔记 写作 文学 忘 课文 学习 记忆 复习 历史 故事 图书 reading learning book notes study memory',
    ],
    [
        '观察',
        '观察 比较 分析 研究 证明 推导 细节 实验 问题 测试 推理 计算 数据 方法 原因 调试 analysis observe experiment research data compare test',
    ],
    [
        '相遇',
        '陪伴 情感 相遇 交流 心情 温暖 人际 情绪 朋友 分享 爱 沟通 关系 团队 合作 家人 温度 relationship friend share love family team',
    ],
    [
        '跃起',
        '探索 未来 突破 创新 创造 梦想 新版 发布 创作 发现 飞 快速 动力 加速 效率 自由 launch release new create dream discover',
    ],
];
const palette = [
    ['#275650', '#96cebd', '#a13f25', '#f1a36f'],
    ['#344a80', '#9eb8f2', '#a3442a', '#f7ac77'],
    ['#604369', '#d5b1da', '#a13e28', '#f2ab75'],
    ['#2c505d', '#92c5d1', '#984126', '#f0ab81'],
    ['#745028', '#e6c69e', '#994228', '#efad8e'],
    ['#354d3b', '#b9d2a1', '#a1462b', '#f3aa6c'],
];
function digest(str) {
    let h = 2166136261;
    for (const c of str) {
        h = Math.imul(h ^ c.codePointAt(0), 16777619);
    }
    return h >>> 0;
}

function classify(r, sections, body) {
    const clean = (text) =>
        text
            .slice(0, 18000)
            .toLowerCase()
            .replace(/[^a-z0-9一-鿿]+/g, ' ');
    const corpus = [r.name, sections, body].map((v) => ' ' + clean(v) + ' ');
    const score = (words) => {
        let total = 0;
        for (const token of new Set(words.split(' '))) {
            const q = /^[a-z]/.test(token) ? ' ' + token + ' ' : token;
            let points = 0;
            for (let j = 0; j < 3; j++) {
                let start = 0,
                    count = 0;
                while (count < 3 && (start = corpus[j].indexOf(q, start)) >= 0) {
                    start += q.length;
                    count++;
                }
                if (count) points += [13, 4, 1][j] + count - 1;
            }
            total += points;
        }
        return total;
    };
    const ranked = exhibits
        .map(([name, motif, words], i) => {
            const v = score(words);
            const n = i === 6 ? Math.min(r.equations * 3, 18) : i === 3 ? Math.min(10, r.fences * 2) : 0;
            return { i, name, motif, total: v + n };
        })
        .sort((a, b) => b.total - a.total);
    const poses = actors
        .map(([name, words], i) => {
            const v = score(words);
            const analysis = i === 3 ? Math.min(28, 4 * r.equations) : 0;
            const exploration =
                i === 5 && r.heads > 5 ? Math.min(21, Math.round((r.heads + r.items) / 2)) : 0;
            return { name, i, total: v + analysis + exploration };
        })
        .sort((a, b) => b.total - a.total);
    const s = digest(
        String(r.seed) + '-' + [r.items, r.tables, r.fences, r.equations, r.heads, r.paragraphs].join('/'),
    );
    const item = ranked[0].total ? ranked[0] : ranked[s % ranked.length];
    const pose = poses[0].total ? poses[0] : poses[(s >>> 11) % poses.length];
    return { item, pose, s };
}

const numbered =
    /^(?:第[一二三四五六七八九十百\d]+[部章节篇讲课]|[一二三四五六七八九十百]+[、.．]|[（(]?\d{1,3}[、.．)） ]|[IVX]+[.． ]|(?:chapter|part|section)\s+\w+)/i;
// Kept out of the standard reader, including keyword scoring and palette selection.
export function illustratedLayout(plan, blocks, previous) {
    const { name, index, count, metrics, density } = plan;
    const r = { ...metrics, seed: digest(name) };
    let sections = '', body = '', hasNumbers = false;
    for (const [i, block] of blocks.entries()) {
        if (i === index) continue;
        if (block.level) {
            if (block.level <= 2 && numbered.test(block.text)) hasNumbers = true;
            if (block.level <= 4 && sections.length < 18000) sections += ' ' + block.text;
        } else if (body.length < 18000) body += ' ' + block.prose;
    }
    // Keep the plate still while writing. A fresh load always derives it from the document.
    let scene = previous?.scene;
    if (!scene) {
        const { item, pose, s } = classify(r, sections, body);
        const actor = pose.i;
        scene = {
            item,
            actor,
            motif: item.motif,
            seed: s,
            flip: Boolean(((s >>> 14) + Number(actor === 1 || actor === 5)) % 2),
            depth: Number(density > 0.5) + (s % 3),
        };
    }
    const cjk = /[\u3400-\u9fff]/.test(name + sections + body.slice(0, 600));
    return {
        ...plan,
        cjk,
        hasNumbers,
        scene,
        minutes: Math.max(1, Math.ceil(count / (cjk ? 320 : 220))),
        colors: previous?.colors ?? palette[(r.seed >>> 13) % palette.length],
    };
}
