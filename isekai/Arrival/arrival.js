(() => {
  const files = document.currentScript.dataset;
  const canvas = document.getElementById("unity-canvas");
  const splash = document.getElementById("arrival");
  const fill = document.getElementById("fill");
  const percent = document.getElementById("percent");
  const phase = document.getElementById("phase");
  const error = document.getElementById("error");
  const retry = error.querySelector("button");
  retry.addEventListener("click", () => location.reload());
  canvas.addEventListener("contextmenu", event => event.preventDefault());
  canvas.addEventListener("pointerdown", () => canvas.focus({preventScroll: true}));

  function fail(text, detail) {
    if (!error.hidden) return;
    if (detail) console.error(detail);
    window.isekaiOpening?.done();
    splash.hidden = false;
    splash.classList.remove("ready");
    document.getElementById("loading").hidden = true;
    document.getElementById("message").textContent = text;
    error.hidden = false;
    retry.focus({preventScroll: true});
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
      if (!canvas.inert) canvas.focus({preventScroll: true});
      splash.classList.add("ready");
      setTimeout(() => { if (error.hidden) splash.hidden = true; }, 260);
    } catch (cause) {
      fail("启动失败，请检查网络和游戏文件后重试。", cause);
    }
  };
  document.head.appendChild(loader);
})();
