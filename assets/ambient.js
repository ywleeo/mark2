/* 背景：motes（MIT, Lucas Marques）的指针层。
   场函数返回 0，所以平时是全黑，只有鼠标经过才有字。
   源码见 assets/vendor/motes.js，许可证见 assets/vendor/motes.LICENSE。 */
import { createMotes, defineEffect } from "./vendor/motes.js";

defineEffect("cursor", {
  glsl: "float field(vec2 cell, float t) { return 0.0; }"
});

(function () {
  "use strict";

  var cv = document.querySelector(".ambient .charfield");
  if (!cv) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  var field;
  try {
    field = createMotes(cv, {
      effect: "cursor",
      pointer: true,
      radius: 80,
      force: 2.0,
      density: 13,
      ink: "#5c584f",
      accent: "#c0b090",
      background: "transparent",
      trail: 0.12,
      brightness: -0.1,
      contrast: 0.95,
      speed: 1,
      respectMotionPreference: true
    });
  } catch (e) {
    return; /* 没有 WebGL2 就不画，页面照常 */
  }

  field.start();
  window.__motes = field;
})();
