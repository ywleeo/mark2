// Mark & Two × 知识博物馆. Crop coordinates use the original 1536 × 1024 sheet space.
const cap = (value, min, max) => Math.min(max, Math.max(min, value));
function random(seed) {
    return () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
    };
}

const sources = [
    new URL('./sheet0.webp', import.meta.url),
    new URL('./sheet1.webp', import.meta.url),
    new URL('./sheet2.webp', import.meta.url),
];
const gallery = [];
function loadSheet(index) {
    if (!gallery[index]) {
        const img = new Image();
        img.src = sources[index].href;
        gallery[index] = img;
    }
    return gallery[index].decode();
}
const photos = new Map();
const cells = [
    [3, 11, 495, 489],
    [530, 8, 483, 500],
    [1121, 6, 322, 493],
    [8, 525, 480, 477],
    [518, 523, 487, 496],
    [1013, 527, 520, 484],
    [43, 12, 431, 464],
    [565, 3, 391, 490],
    [1040, 19, 487, 458],
    [21, 510, 481, 506],
    [553, 508, 435, 512],
    [1044, 509, 471, 497],
    [97, 33, 330, 449],
    [562, 39, 388, 443],
    [1027, 94, 430, 387],
    [67, 634, 420, 333],
    [552, 571, 385, 397],
    [1036, 523, 424, 442],
];
// Key the paper at draw time, once per motif. Enclosed white areas (eyes and book pages) keep their tone.
function plateCell(i) {
    if (photos.has(i)) return photos.get(i);
    const img = gallery[Math.floor(i / 6)];
    if (!img.naturalWidth) return null;
    const [x, y, w, h] = cells[i],
        sc = img.naturalWidth / 1536;
    const c = document.createElement('canvas');
    c.width = Math.round(w * sc);
    c.height = Math.round(h * sc);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, x * sc, y * sc, w * sc, h * sc, 0, 0, c.width, c.height);
    const { width: W, height: H } = c,
        pix = ctx.getImageData(0, 0, W, H),
        p = pix.data;
    const visited = new Uint8Array(W * H),
        stack = new Int32Array(W * H);
    let end = 0;
    const visit = (i) => {
        if (visited[i]) return;
        visited[i] = 1;
        const j = i * 4,
            l = Math.min(p[j], p[j + 1] + 3, p[j + 2] + 7);
        if (l > 214) {
            p[j + 3] = Math.round(255 * cap((239 - l) / 24, 0, 1));
            stack[end++] = i;
        }
    };
    for (let x = 0; x < W; x++) {
        visit(x);
        visit((H - 1) * W + x);
    }
    for (let y = 0; y < H; y++) {
        visit(y * W);
        visit(y * W + W - 1);
    }
    for (let j = 0; j < end; j++) {
        const k = stack[j];
        if (k % W) visit(k - 1);
        if ((k + 1) % W) visit(k + 1);
        if (k >= W) visit(k - W);
        if (k < W * (H - 1)) visit(k + W);
    }
    if (i === 1 || i === 6 || i === 9) {
        for (let j = 0; j < p.length; j += 4) {
            p[j + 3] = Math.min(
                p[j + 3],
                Math.round(255 * cap((243 - Math.min(p[j], p[j + 1] + 3, p[j + 2] + 10)) / 26, 0, 1)),
            );
        }
    }
    ctx.putImageData(pix, 0, 0);
    photos.set(i, c);
    return c;
}

// CSS scales a single high-resolution raster as the pane changes size.
export async function drawPlate(scene, night) {
    await Promise.all([loadSheet(Math.floor(scene.item.i / 6)), loadSheet(2)]);
    const c = document.createElement('canvas');
    c.width = 1008;
    c.height = 612;
    const g = c.getContext('2d');
    g.scale(1.2, 1.2);
    g.imageSmoothingQuality = 'high';
    compose(g, scene, night);
    return new Promise((resolve, reject) =>
        c.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Empty plate')))),
    );
}
function compose(g, scene, night) {
    const { item, seed, actor, motif, flip, depth } = scene;
    const rng = random(seed),
        tau = Math.PI * 2;
    const ink = night ? '#e7daba' : '#263f40',
        red = night ? '#ffad82' : '#ab4123',
        brass = night ? '#f0bc72' : '#a66a14';
    const light = night ? '#ebd49c' : '#f7dc97';
    const orbit = motif === '天轨',
        machine = motif === '刻度',
        garden = motif === '枝叶';
    const floating = [6, 7, 8, 10].includes(item.i);
    const lift = floating ? 32 + rng() * 32 : 0;
    const ox = 568 + rng() * 25,
        oh = (floating ? 310 : 357) + rng() * 30;
    const oy = 438 - oh * 0.5 - lift;
    const h = (actor === 3 ? 189 : actor === 2 ? 237 : 256) + rng() * 22;
    const mx = 223 + rng() * 30,
        my = 452 - h * 0.5 - (actor === 5 ? 60 : 0);
    const accent = machine ? red : brass;
    if (flip) {
        g.translate(840, 0);
        g.scale(-1, 1);
    }
    const path = (points, color, width = 1, a = 0.7, dash = []) => {
        g.save();
        g.globalAlpha = a;
        g.strokeStyle = color;
        g.lineWidth = width;
        g.setLineDash(dash);
        g.beginPath();
        points(g);
        g.stroke();
        g.restore();
    };
    const line = (x, y, X, Y, col, w, a, d) =>
        path(
            (p) => {
                p.moveTo(x, y);
                p.lineTo(X, Y);
            },
            col,
            w,
            a,
            d,
        );
    const ellipse = (x, y, u, v, angle, col, w, a, d, start = 0, end = tau) =>
        path((p) => p.ellipse(x, y, u, v, angle, start, end), col, w, a, d);
    const circle = (x, y, r, color, a = 1) => {
        g.save();
        g.globalAlpha = a;
        g.fillStyle = color;
        g.beginPath();
        g.arc(x, y, r, 0, tau);
        g.fill();
        g.restore();
    };
    function star(x, y, s, clr = brass) {
        g.save();
        g.translate(x, y);
        for (let i = 0; i < 8; i++) {
            g.rotate(tau / 8);
            const v = i % 2 ? s : s * 0.53;
            g.fillStyle = i % 2 ? clr : accent;
            g.beginPath();
            g.moveTo(0, -v);
            g.lineTo(0, 1);
            g.lineTo(v * 0.13, 0);
            g.fill();
            g.fillStyle = light;
            g.beginPath();
            g.moveTo(0, -v);
            g.lineTo(-v * 0.14, 0);
            g.lineTo(0, 1);
            g.fill();
            line(0, -v, -v * 0.14, 0, clr, 0.7, 0.96);
        }
        g.restore();
    }
    function sphere(x, y, s, col) {
        g.save();
        circle(x, y, s, night ? '#454643' : '#fff2c8');
        g.beginPath();
        g.arc(x, y, s, 0, tau);
        g.clip();
        g.translate(x, y);
        g.rotate(-0.48);
        for (let j = -s; j < s; j += 2.2) {
            const t = Math.sqrt(s * s - j * j);
            path(
                (p) => {
                    p.moveTo(j, -t);
                    p.quadraticCurveTo(j - s * 0.39, 0, j, t);
                },
                col,
                cap(1.1 + j / s, 0.45, 2),
                0.9,
            );
        }
        g.restore();
        ellipse(x, y, s, s, 0, col, 1.3, 0.95);
    }
    function bloom(x, y, w, h, a, clr) {
        g.save();
        g.translate(x, y);
        g.rotate(a);
        path(
            (p) => {
                p.moveTo(0, 0);
                p.bezierCurveTo(-w, -h * 0.55, -w * 0.65, -h * 0.77, 0, -h);
                p.bezierCurveTo(w * 0.92, -h * 0.71, w * 0.79, -h * 0.25, 0, 0);
            },
            clr,
            1.3,
            0.79,
        );
        line(0, 0, 0, -h, clr, 1, 0.8);
        for (let k = 2; k < 16; k++) {
            const v = k / 17;
            line(0, -h * v, w * 0.55 * Math.sin(Math.PI * v), -h * v - h * 0.11, clr, 0.78, 0.82);
            line(0, -h * v, -w * 0.54 * Math.sin(Math.PI * v), -h * v - h * 0.115, clr, 0.8, 0.8);
        }
        g.restore();
    }
    const ground = (x, y, len) => {
        for (let k = 0; k < 29; k++) {
            const xp = x + (rng() - 0.5) * len * 1.35,
                v = y + rng() * 9;
            line(xp, v, xp + rng() * len * 0.32, v - 0.5, ink, 0.8 + rng(), rng() * 0.4);
        }
    };
    const tilt = -0.15 - rng() * 0.29;
    const ax = cap(ox, 240, 597),
        ay = cap(oy, 232, 268);
    // The engraved ground and the construction lines form one independent layer.
    {
        const glow = g.createRadialGradient(ox, oy, 40, ox, oy, 260);
        glow.addColorStop(0, night ? '#f5d9942c' : '#ddb04f21');
        glow.addColorStop(1, night ? '#efca7200' : '#f6da8700');
        g.fillStyle = glow;
        g.fillRect(0, 0, 840, 510);
        const cx = 456 + 31 * rng(),
            cy = 241 + rng() * 25;
        if (orbit) {
            ellipse(422, 250, 395, 124, tilt, ink, 1.3, 0.62);
            ellipse(420, 255, 405, 125, tilt, brass, 1, 0.7, [3, 6]);
            ellipse(cx, cy, 326, 212, 0.24, brass, 1.3, 0.72, [8, 5, 2, 5]);
            ellipse(ax, ay, 202, 205, 0, ink, 0.85, 0.54);
            ellipse(ax, ay, 218, 219, 0, ink, 1, 0.39, [2, 4]);
            const u = rng() * 0.22 - 0.12;
            sphere(422 - 395 * Math.cos(tilt) + u * 10, 250 - 395 * Math.sin(tilt) + u * 10, 15, ink);
            for (let j = 0; j < 3; j++) sphere(230 + 45 * j, 97 - j * 11, 6 + j * 3, brass);
            star(165, 143, 23, ink);
        } else if (machine) {
            const a = 186 + 10 * rng();
            g.save();
            g.translate(ax - ox, ay - oy);
            for (let k = 0; k < 3; k++)
                ellipse(
                    ox,
                    oy,
                    a + 12 * k,
                    a + 12 * k,
                    0,
                    ink,
                    k === 1 ? 1.4 : 0.8,
                    0.47,
                    k === 2 ? [4, 4] : [],
                );
            for (let j = 0; j < 180; j++) {
                const angle = (j * tau) / 180,
                    v = Math.cos(angle),
                    w = Math.sin(angle),
                    l = j % 5 ? 6 : 16;
                line(
                    ox + v * (a + 13),
                    oy + w * (a + 13),
                    ox + v * (a + 13 + l),
                    oy + w * (a + 13 + l),
                    ink,
                    j % 5 ? 0.85 : 1.45,
                    j % 5 ? 0.4 : 0.76,
                );
            }
            g.restore();
            for (let j = 0; j < 4; j++) {
                const y = 125 + j * 85;
                line(60, y, 793, y, ink, 0.75, 0.38, [5, 4]);
                line(81, y - 7, 81, y + 7, red, 1.4, 0.99);
            }
            for (let i = 0; i < 3; i++) {
                const x = 145 + 79 * i,
                    y = 145 - 26 * i;
                ellipse(x, y, 39 + i * 3, 39 + i * 3, 0, brass, 1.2, 0.8);
                line(x - 52, y, x + 52, y, ink, 0.95, 0.56);
                line(x, y - 52, x, y + 52, ink, 0.95, 0.58);
                sphere(x, y, 9, brass);
            }
            line(41, 183, 390, 67, red, 1.2, 0.75);
        } else if (garden) {
            for (let i = 0; i < 3; i++) {
                ellipse(
                    464,
                    251,
                    320 + i * 12,
                    177 + i * 9,
                    -0.25,
                    brass,
                    1.1,
                    0.65,
                    i === 1 ? [2, 5] : [],
                    0.85,
                    5.1,
                );
            }
            for (const side of [1, -1]) {
                g.save();
                if (side === -1) {
                    g.translate(840, 0);
                    g.scale(-1, 1);
                }
                g.translate(149, 442);
                g.rotate(side === 1 ? -0.16 : 0.04);
                path(
                    (p) => {
                        p.moveTo(0, 0);
                        p.bezierCurveTo(-70, -100, -91, -271, 61, -328);
                    },
                    ink,
                    1.7,
                    0.75,
                );
                for (let j = 0; j < 12; j++) {
                    const t = (j + 1) / 14,
                        u = 1 - t,
                        x = 3 * u * u * t * -70 + 3 * u * t * t * -91 + 61 * t * t * t,
                        y = 3 * u * u * t * -100 + 3 * u * t * t * -271 - 328 * t * t * t;
                    bloom(
                        x,
                        y,
                        9 + 10 * rng(),
                        36 + 45 * rng(),
                        (j % 2 ? -0.75 : 0.68) + t * 1.3 - 0.49,
                        j % 3 ? ink : brass,
                    );
                    if (j % 3 === 1) circle(x, y, 4, red, 0.9);
                }
                g.restore();
            }
            star(319, 112, 22);
        } else {
            for (let i = 0; i < 2; i++) {
                const a = 221 - i * 30;
                ellipse(ax, ay, a, a, 0, ink, 0.97, 0.54, i ? [5, 5] : []);
                const sides = 5 + i + depth;
                const verts = Array.from({ length: sides }, (_, k) => [
                    ax + a * Math.cos((tau * k) / sides + tilt),
                    ay + a * Math.sin((tau * k) / sides + tilt),
                ]);
                for (let j = 0; j < sides; j++) {
                    line(...verts[j], ...verts[(j + 2) % sides], brass, 0.85, 0.59);
                    sphere(...verts[j], 4.2, red);
                }
            }
            for (let j = 0; j < 15; j++) {
                path(
                    (p) => {
                        p.moveTo(38, 273);
                        p.bezierCurveTo(155, 315 - j * 14, 236, -73 + j * 8, 433, 158 + j * 8);
                    },
                    ink,
                    0.84,
                    0.45,
                );
            }
            ellipse(209, 126, 48, 48, 0, brass, 1, 0.82);
            line(209, 51, 209, 217, ink, 0.8, 0.69);
            line(140, 126, 268, 126, ink, 0.8, 0.69);
            sphere(209, 126, 18, ink);
        }
        const m = 34 + depth * 5;
        for (let j = 0; j < m; j++) {
            const x = 42 + 750 * rng(),
                y = 30 + 414 * rng();
            if (j % 12 === 0) star(x, y, 6 + 9 * rng(), ink);
            else circle(x, y, 0.65 + rng() * 1.55, j % 3 ? brass : ink, 0.66);
        }
        star(78 + rng() * 50, 83 + rng() * 88, 19 + 9 * rng());
        star(715 + rng() * 60, 61 + rng() * 45, 17);
        star(374, 389, 12);
        if (!floating) ground(ox, 434, 246);
        ground(mx - 20, 450, 185);
        if (floating) ellipse(ox, 430, 80, 8, 0, brass, 1.25, 0.55, [4, 4]);
        line(126, 460, 757, 460, ink, 0.7, 0.28);
    }
    function put(i, x, y, height, angle) {
        const sprite = plateCell(i);
        if (!sprite) return;
        const width = (sprite.width / sprite.height) * height;
        g.save();
        g.translate(x, y);
        g.rotate(angle);
        if (night) {
            g.shadowColor = i >= 12 ? '#fff0cc' : '#f4e2c6';
            g.shadowBlur = i >= 12 ? 5 : 2;
            g.drawImage(sprite, -width / 2, -height / 2, width, height);
            g.shadowBlur = i >= 12 ? 13 : 0;
        }
        g.drawImage(sprite, -width / 2, -height / 2, width, height);
        g.restore();
    }
    put(item.i, ox, oy, oh, floating && item.i !== 7 ? tilt * 0.3 : 0);
    {
        if (night) {
            const halo = g.createRadialGradient(mx, my, 15, mx, my, 192);
            halo.addColorStop(0, '#f4d19742');
            halo.addColorStop(1, '#f4d19700');
            g.fillStyle = halo;
            g.fillRect(mx - 200, my - 200, 400, 400);
        }
        put(actor + 12, mx, my, h, 0);
    }
}
