(() => {
  const files = document.currentScript.dataset;
  const canvas = document.getElementById("unity-canvas");
  const splash = document.getElementById("arrival");
  const fill = document.getElementById("fill");
  const percent = document.getElementById("percent");
  const phase = document.getElementById("phase");
  const error = document.getElementById("error");
  const retry = error.querySelector("button");
  const party = splash.querySelector(".party");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let finished = false, march, checking, exitTimer, posterTimer;
  retry.addEventListener("click", () => location.reload());
  canvas.addEventListener("contextmenu", event => event.preventDefault());
  canvas.addEventListener("pointerdown", () => canvas.focus({preventScroll: true}));

  function fail(text, detail) {
    if (!error.hidden) return;
    finished = true;
    stop();
    if (detail) console.error(detail);
    window.isekaiOpening?.done();
    splash.hidden = false;
    splash.classList.remove("ready");
    document.getElementById("loading").hidden = true;
    document.getElementById("message").textContent = text;
    error.hidden = false;
    retry.focus({preventScroll: true});
  }

  // The poster is the default. Unity never awaits the optional renderer.
  function stop() {
    clearTimeout(exitTimer);
    clearTimeout(posterTimer);
    checking?.disconnect();
    splash.removeEventListener("click", enter);
    reduced.removeEventListener?.("change", onMotion);
    try { march?.dispose(); } catch { /* A lost graphics context must not block Unity. */ }
    march = null;
    party.classList.remove("moving");
    party.textContent = "";
  }
  function enter() {
    stop();
    if (!error.hidden) return;
    splash.hidden = true;
    if (!canvas.inert) canvas.focus({preventScroll: true});
  }
  function onMotion() {
    if (reduced.matches) finished ? enter() : stop();
  }
  function reveal() {
    finished = true;
    splash.classList.add("ready");
    const moving = party.classList.contains("moving");
    if (!march || reduced.matches || canvas.inert || (!moving && performance.now() >= 1200)) return enter();
    splash.addEventListener("click", enter, {once: true});
    exitTimer = setTimeout(enter, 830);
    // A fast cached Unity start can race the first worker frame. A late
    // salute can use this transition, but must never restart its deadline.
    if (moving) salute();
    else posterTimer = setTimeout(enter, 175);
  }
  function salute() {
    clearTimeout(posterTimer);
    try { march.finish(); } catch { enter(); }
  }

  function startMarch() {
    if (document.documentElement.classList.contains("checking")) return;
    checking.disconnect();
    if (finished || canvas.inert || document.body.classList.contains("choosing") ||
        reduced.matches || !window.DecompressionStream || !window.createImageBitmap) return;
    reduced.addEventListener?.("change", onMotion);
    const resolution = () => Math.round(party.clientWidth * Math.min(2, devicePixelRatio || 1));
    const title = splash.querySelector(".title");
    const titleY = () => {
      const panel = party.getBoundingClientRect(), text = title.getBoundingClientRect();
      return (panel.bottom - text.top - text.height / 2) * 1734 / panel.height;
    };
    const surface = () => {
      const c = document.createElement("canvas");
      c.width = resolution();
      c.height = Math.round(c.width * 1734 / 780);
      party.textContent = "";
      party.appendChild(c);
      return c;
    };
    const abort = new AbortController();
    let worker, renderer, observer;
    const ready = () => {
      if (abort.signal.aborted) return;
      party.classList.add("moving");
      if (finished) return salute();
      if (window.ResizeObserver) {
        observer = new ResizeObserver(() => {
          if (worker) worker.postMessage({width: resolution(), titleY: titleY()});
          else renderer?.resize(resolution(), titleY());
        });
        observer.observe(splash);
      }
    };
    const failed = () => {
      if (!abort.signal.aborted) finished ? enter() : stop();
    };
    const script = file => new Promise((resolve, reject) => {
      const tag = document.createElement("script");
      tag.fetchPriority = "low";
      tag.onload = resolve;
      tag.onerror = reject;
      tag.src = "Arrival/" + file;
      document.head.appendChild(tag);
    });
    march = {
      finish() {
        if (worker) worker.postMessage("finish");
        else renderer.finish();
      },
      dispose() {
        abort.abort();
        observer?.disconnect();
        if (worker) {
          if (party.classList.contains("moving")) worker.postMessage("dispose");
          else worker.terminate();
        }
        renderer?.dispose();
      }
    };
    async function mainThread() {
      observer?.disconnect();
      party.classList.remove("moving");
      worker?.terminate();
      worker = null;
      if (finished || abort.signal.aborted) return;
      try {
        await Promise.all([script("spine-webgl.min.js"), script("march.js?v=12")]);
        if (abort.signal.aborted) return;
        renderer = await window.createMarch(surface(), "Arrival/", abort.signal);
        if (abort.signal.aborted) return renderer.dispose();
        renderer.resize(resolution(), titleY());
        renderer.run(Math.max(0, 1200 - performance.now()), failed);
        ready();
      } catch { failed(); }
    }
    if (window.Worker && HTMLCanvasElement.prototype.transferControlToOffscreen) {
      try {
        worker = new Worker("Arrival/march.js?v=12");
        worker.onerror = event => {
          event.preventDefault();
          if (party.classList.contains("moving")) failed();
          else mainThread();
        };
        worker.onmessage = ({data}) => {
          if (data === "ready") ready();
          else if (data === "unsupported") mainThread();
          else failed();
        };
        const offscreen = surface().transferControlToOffscreen();
        worker.postMessage({canvas: offscreen, titleY: titleY(), delay: Math.max(0, 1200 - performance.now())}, [offscreen]);
        return;
      } catch { /* Some browsers expose OffscreenCanvas without worker WebGL. */ }
    }
    mainThread();
  }
  if (location.protocol === "file:") {
    retry.hidden = true;
    fail("请通过本地服务打开游戏。");
    return;
  }
  if (!window.WebAssembly || !window.WebGL2RenderingContext) {
    fail("当前浏览器无法启动游戏，请更新浏览器并开启硬件加速。");
    return;
  }
  // Some WebKit drivers accept ETC2 sub-image uploads at every mip level
  // but overwrite level 0 and leave the smaller levels transparent. A single
  // pixel checks Unity's sRGB storage path before committing the game canvas.
  function brokenEtcMipmaps() {
    const surface = document.createElement("canvas");
    surface.width = surface.height = 1;
    const gl = surface.getContext("webgl2", {antialias: false});
    if (!gl) return false;
    try {
      const etc = gl.getExtension("WEBGL_compressed_texture_etc");
      if (!etc) return false;
      const program = gl.createProgram();
      function attach(type, source) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, "#version 300 es\n" + source);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
      }
      attach(gl.VERTEX_SHADER, "void main(){gl_Position=vec4(0,0,0,1); gl_PointSize=1.0;}");
      attach(gl.FRAGMENT_SHADER, `
        precision highp float;
        uniform highp sampler2D atlas;
        out vec4 color;
        void main() {
          color = vec4(texelFetch(atlas, ivec2(0), 0).r,
                       texelFetch(atlas, ivec2(0), 1).g,
                       texelFetch(atlas, ivec2(0), 2).b, 1.0);
        }`);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
      gl.useProgram(program);
      const target = gl.TEXTURE_2D, format = etc.COMPRESSED_SRGB8_ALPHA8_ETC2_EAC;
      gl.bindTexture(target, gl.createTexture());
      gl.texStorage2D(target, 3, format, 64, 64);
      gl.texParameteri(target, gl.TEXTURE_MAX_LEVEL, 2);
      gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_NEAREST);
      // Each 4x4 EAC/ETC block has 8 alpha bytes then 8 RGB bytes.
      // Write solid red, green, blue to levels 0, 1, 2 respectively.
      for (let level = 0; level < 3; level++) {
        const size = 64 >> level, blocks = new Uint8Array(size * size);
        for (let i = 0; i < blocks.length; i += 16) blocks[i] = blocks[i + 8 + level] = 255;
        gl.compressedTexSubImage2D(target, level, 0, 0, size, size, format, blocks);
      }
      gl.drawArrays(gl.POINTS, 0, 1);
      const pixel = new Uint8Array(4);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return !gl.isContextLost() && gl.getError() === gl.NO_ERROR && pixel[3] === 255 &&
        (pixel[0] < 248 || pixel[1] < 248 || pixel[2] < 248);
    } finally {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  }

  function checkWebKitTextures() {
    if (!navigator.vendor?.startsWith("Apple")) return;
    try {
      if (!brokenEtcMipmaps()) return;
    } catch { return; }
    // Let Unity decode the existing assets using its normal RGBA fallback.
    // Limit the capability override to Unity, preserving its context options
    // and the independent Spine renderer on the loading screen.
    const original = canvas.getContext;
    let configured;
    canvas.getContext = function guardedContext(type, ...args) {
      const gl = original.call(this, type, ...args);
      if (type === "webgl2" && gl && gl !== configured) {
        configured = gl;
        // Emscripten can wrap this method before the first WebGL2 request.
        if (canvas.getContext === guardedContext) delete canvas.getContext;
        const list = gl.getSupportedExtensions.bind(gl), get = gl.getExtension.bind(gl);
        const isEtc = name => /^WEBGL_compressed_texture_etc$/i.test(name);
        gl.getSupportedExtensions = () => list()?.filter(name => !isEtc(name)) ?? null;
        gl.getExtension = name => isEtc(name) ? null : get(name);
      }
      return gl;
    };
  }

  // Unity handles the canvas buffer and input coordinates together. Re-evaluate
  // the pixel budget when rotating or moving between different DPI displays.
  function pixelRatio() {
    return Math.min(window.devicePixelRatio || 1, 1080 / Math.max(canvas.clientWidth, 1));
  }
  const config = {
    dataUrl: "Build/" + files.assets,
    frameworkUrl: "Build/" + files.framework,
    codeUrl: "Build/" + files.wasm,
    // Only content-addressed builds are safe to reuse across releases.
    cacheControl: url => /\/(?:[a-f0-9]{32}\.(?:data|wasm|framework\.js)\.unityweb|[a-z]+-[a-f0-9]{32}\.bundle)$/i.test(url)
      ? "immutable" : "must-revalidate",
    streamingAssetsUrl: "StreamingAssets",
    companyName: "Isekai",
    productName: "异世界",
    productVersion: files.version,
    devicePixelRatio: pixelRatio(),
    autoSyncPersistentDataPath: true,
    errorHandler(cause) {
      fail("游戏无法启动，请重新加载。", cause);
      return true;
    },
    showBanner(message, type) {
      if (type === "error") fail("启动失败，请检查网络和游戏文件后重试。", message);
      else console.warn(message);
    }
  };
  const loader = document.createElement("script");
  loader.src = "Build/" + files.loader;
  loader.onerror = () => fail("未能载入游戏，请检查网络和游戏文件后重试。");
  loader.onload = async () => {
    try {
      checkWebKitTextures();
      const player = await createUnityInstance(canvas, config, value => {
        const p = Math.floor(value * 100);
        window.isekaiOpening?.progress(p);
        fill.style.width = percent.textContent = p + "%";
        fill.parentElement.setAttribute("aria-valuenow", p);
        phase.textContent = p < 90 ? "正在载入" : "正在启动";
      });
      if (!error.hidden) return;
      try {
        for (const file of [files.assets, files.wasm, files.framework])
          localStorage.setItem("isekai:loaded:" + file.split(".")[1], file);
      } catch { /* Loading does not depend on this hint. */ }
      const resize = () => { player.Module.devicePixelRatio = pixelRatio(); };
      resize();
      window.addEventListener("resize", resize);
      if (window.ResizeObserver) new ResizeObserver(resize).observe(canvas);
      window.isekaiOpening?.loaded();
      reveal();
    } catch (cause) {
      fail("启动失败，请检查网络和游戏文件后重试。", cause);
    }
  };
  document.head.appendChild(loader);
  checking = new MutationObserver(startMarch);
  checking.observe(document.documentElement, {attributes: true, attributeFilter: ["class"]});
  startMarch();
  window.addEventListener("pagehide", () => finished ? enter() : stop(), {once: true});
})();
