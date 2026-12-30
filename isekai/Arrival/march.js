// The worker, the main-thread fallback and the offline poster share this scene.
// World units are 780 across, with +Y up. The HUD stays in the HTML layer.
(() => {
  const width = 780, height = 1734, scale = .42, speed = 680 * scale;
  // The road owns travel speed. Convert distance to each rig’s cycle below.
  const party = [
    {name: "Hunter", x: 137, y: 536, size: scale, phase: .25},
    {name: "Warrior", x: 592, y: 516, size: scale, phase: 0},
    {name: "Mage", x: 350, y: 500, size: scale * 86 / 90, phase: .105}
  ];
  const smooth = (t, start, end) => {
    const f = Math.max(0, Math.min(1, (t - start) / (end - start)));
    return f * f * (3 - 2 * f);
  };
  const mod = (t, n) => t - Math.floor(t / n) * n;
  const seed = n => mod(Math.sin(127.1 * n + 3.7) * 43758.54, 1);

  // Small, premultiplied stamps for contact shadows, dust, petals and glints.
  function stamp(kind) {
    const c = typeof OffscreenCanvas === "function" ? new OffscreenCanvas(96, 96) :
      Object.assign(document.createElement("canvas"), {width: 96, height: 96});
    const g = c.getContext("2d");
    g.fillStyle = "white";
    if (kind === "dusk") {
      const gradient = g.createLinearGradient(0, 0, 0, 96);
      gradient.addColorStop(0, "#142d3c00");
      gradient.addColorStop(.32, "#102c3d");
      gradient.addColorStop(1, "#0c2334");
      g.fillStyle = gradient;
      g.fillRect(0, 0, 96, 96);
    } else if (kind === "mist") {
      const gradient = g.createRadialGradient(48, 48, 0, 48, 48, 48);
      gradient.addColorStop(0, "#fff");
      gradient.addColorStop(.45, "#ffffff80");
      gradient.addColorStop(1, "#ffffff00");
      g.fillStyle = gradient;
      g.fillRect(0, 0, 96, 96);
    } else if (kind === "star") {
      g.translate(48, 48);
      g.moveTo(0, -47);
      for (let n = 0; n < 4; n++) {
        g.bezierCurveTo(2, -5, 5, -2, 47, 0);
        g.rotate(Math.PI / 2);
      }
      g.fill();
    } else {
      g.moveTo(7, 50);
      g.bezierCurveTo(42, 45, 64, 4, 88, 24);
      g.bezierCurveTo(92, 54, 53, 88, 7, 50);
      g.fill();
    }
    return c;
  }

  async function createMarch(canvas, base, signal) {
    const resources = ["SunlitMeadow", "Far1", "Arch", "Path", "Banks", ...party.map(p => p.name)];
    async function request(file) {
      // Slot tints live in Party.bin and can change independently of the atlases.
      const revision = file === "Party.bin" ? "?v=13" :
        file === "Warrior.webp" ? "?v=8" :
        ["Mage.webp", "Hunter.webp"].includes(file) ? "?v=6" :
        file === "SunlitMeadow.webp" || file === "Path.webp" ? "?v=3" : "";
      const response = await fetch(base + file + revision, {priority: "low", signal});
      if (!response.ok) throw new Error(file);
      return response;
    }
    const assets = Promise.all([
      request("Party.bin").then(r => new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).json()),
      ...resources.map(async name => {
        const blob = await (await request(name + ".webp")).blob();
        return createImageBitmap(blob, {premultiplyAlpha: "premultiply"});
      })
    ]);
    // Initiate the low-priority transfers before the worker's synchronous import.
    if (typeof document === "undefined") importScripts("spine-webgl.min.js");
    const S = self.spine;
    const [rigs, ...images] = await assets;
    if (signal?.aborted) throw new Error("aborted");
    const context = new S.ManagedWebGLRenderingContext(canvas, {alpha: false, antialias: true, depth: false});
    const gl = context.gl;
    if (!gl) throw new Error("unsupported");
    const textures = {};
    let renderer, frame, ended = false;
    function dispose() {
      if (ended) return;
      ended = true;
      cancelAnimationFrame(frame);
      for (const texture of Object.values(textures)) texture.dispose();
      renderer?.dispose();
      context.dispose();
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
    let actors;
    try {
      renderer = new S.SceneRenderer(canvas, context, false);
      resources.forEach((name, i) => {
        textures[name] = new S.GLTexture(context, images[i], true);
        images[i].close();
      });
      for (const kind of ["mist", "star", "petal", "dusk"])
        textures[kind] = new S.GLTexture(context, stamp(kind), false);
      actors = party.map(p => {
        const rig = rigs[p.name], atlas = new S.TextureAtlas(rig.atlas);
        atlas.pages[0].setTexture(textures[p.name]);
        const reader = new S.SkeletonJson(new S.AtlasAttachmentLoader(atlas));
        const data = reader.readSkeletonData(rig.skeleton);
        const k = new S.Skeleton(data);
        k.x = p.x;
        k.y = p.y;
        k.scaleX = k.scaleY = p.size;
        // Warrior's boots already have independent IK targets. On the two
        // ranged rigs the torso is also the leg parent. Delay those tracks
        // until the road is stationary so lifting an arm cannot drag a foot.
        const salute = data.findAnimation(p.name === "Mage" ? "cast" : "victory");
        const walk = data.findAnimation("walk");
        if (!(walk?.duration > 0 && rig.walkStride > 0)) throw new Error("Invalid gait for " + p.name);
        const secondsPerUnit = walk.duration / (rig.walkStride * p.size);
        const actor = {...p, k, idle: data.findAnimation("idle"), walk, salute, secondsPerUnit};
        if (p.name !== "Warrior") {
          const lower = [], upper = [];
          for (const track of salute.timelines) {
            const bone = data.bones[track.boneIndex]?.name;
            (/^(Torso|(Far)?(Thigh|Shin|Foot))$/.test(bone) ? lower : upper).push(track);
          }
          actor.salute = new S.Animation("gesture", upper, salute.duration);
          actor.settle = new S.Animation("settle", lower, salute.duration);
        }
        return actor;
      });
    } catch (error) {
      dispose();
      throw error;
    }

    let age = 0, distance = 0, walking = 0, stopping = -1, velocity = 0;
    // Each column has its own clock. Change equipment only while fully
    // offscreen, preserving the time left over at each wrap.
    const lanes = 9, perLane = 9, span = height + 160;
    const drops = [];
    const quad = new Float32Array(32), triangles = [0, 1, 2, 2, 3, 0];
    let rainStart, titleY = 1380;
    function choose(drop) {
      drop.item = Math.floor(Math.random() * 24);
      drop.x = (drop.lane + .30 + Math.random() * .40) * width / lanes;
      drop.angle = Math.random() * 2 * Math.PI;
      drop.spin = (.55 + Math.random() * 1.4) * (Math.random() < .5 ? -1 : 1);
      drop.radius = 23 + Math.random() * 20;
    }
    async function startRain() {
      // Optional, low-priority decoration. The party and Unity never await it.
      const blob = await (await request("Equipment.webp")).blob();
      const atlas = await createImageBitmap(blob, {premultiplyAlpha: "premultiply"});
      try {
        if (ended || signal?.aborted || gl.isContextLost()) return;
        textures.gear = new S.GLTexture(context, atlas, false);
      } finally { atlas.close(); }
      rainStart = age;
      for (let lane = 0; lane < lanes; lane++) {
        const offset = Math.random(), speed = 285 + 195 * Math.random();
        for (let i = 0; i < perLane; i++) {
          const phase = mod((i + offset + Math.random() * .38) / perLane, 1);
          const drop = {lane, speed, y: height + 80 - span * phase};
          choose(drop);
          drops.push(drop);
        }
      }
    }
    function rain(dt) {
      if (!drops.length) return;
      const fade = smooth(age - rainStart, 0, .34);
      const cam = renderer.camera;
      const heading = cam.position.y + (titleY - height / 2) * cam.zoom;
      for (const drop of drops) {
        drop.y -= dt * drop.speed;
        if (drop.y < -80) {
          drop.y += span;
          choose(drop);
        }
        drop.angle += dt * drop.spin;
        const y = drop.y, x = drop.x + 17 * Math.sin(age * 1.65 + drop.lane + y * .003);
        const dx = drop.radius * Math.cos(drop.angle), dy = drop.radius * Math.sin(drop.angle);
        // Keep the path continuous behind the title, faces and progress text.
        const title = (1 - smooth(Math.abs(y - heading), 65, 165)) * (1 - smooth(Math.abs(x - 390), 175, 310));
        const near = smooth(y, 360, 590) * (1 - smooth(y, 980, 1120));
        const footer = 1 - smooth(y, 245, 400);
        const alpha = fade * (.49 + (drop.radius - 23) * .02) *
          (1 - .93 * title) * (1 - .59 * near) * (1 - .67 * footer);
        const u = drop.item % 6, v = Math.floor(drop.item / 6);
        // Match SceneRenderer's single-color vertex format. All quads
        // share the same atlas and the active Spine batch.
        for (let i = 0; i < 4; i++) {
          const right = i === 1 || i === 2, top = i >= 2;
          const j = i * 8;
          quad[j] = x + (right ? dx : -dx) - (top ? dy : -dy);
          quad[j+1] = y + (right ? dy : -dy) + (top ? dx : -dx);
          quad[j+2] = quad[j+3] = quad[j+4] = quad[j+5] = alpha;
          quad[j+6] = (u + (right ? 1 : 0)) / 6;
          quad[j+7] = (v + (top ? 0 : 1)) / 4;
        }
        renderer.batcher.draw(textures.gear, quad, triangles);
      }
    }
    function stride(k, name, time, duration, amount) {
      // Transfer weight through the shoulders. Elbows and wrists trail by a
      // few frames. Use the stride itself as the clock, including braking.
      const phase = time * 2 * Math.PI / duration;
      const swing = Math.sin(phase), load = Math.sin(2 * phase - .7);
      const turn = (bone, degrees) => k.findBone(bone).pose.rotation += degrees * amount;
      if (name === "Warrior") {
        // Match SpineSkin.SteadyStride at full speed. Blend the correction
        // out before the salute, keeping both ankle targets on the road.
        const hip = k.findBone("WalkHip").pose, back = k.findBone("WalkSpine").pose;
        const neck = k.findBone("WalkNeck");
        back.x += (-16 - hip.x) * .60 * amount;
        back.y += (498 - hip.y) * .58 * amount;
        back.rotation += (-3.1 - back.rotation) * .60 * amount;
        neck.pose.y += (neck.data.setupPose.y - neck.pose.y) * .56 * amount;
        neck.pose.rotation += (2.35 - neck.pose.rotation) * .60 * amount;
        turn("WalkForearm", 5.6 * Math.cos(phase - .16));
        turn("WalkSword", 3.4 * Math.sin(phase - .3));
        turn("WalkFarForearm", 7 * Math.sin(phase - .8) - 5);
        turn("WalkCape3", 3.2 * Math.sin(2 * phase - 1.25));
        turn("WalkCape4", 4.5 * Math.sin(2 * phase - 1.98));
        turn("WalkCape5", 6 * Math.sin(2 * phase - 2.6));
      } else if (name === "Hunter") {
        // The hood turns ahead of the body. Let the bow settle in the far hand
        // while the free shoulder swings, without changing the leg parent.
        turn("Head", 1.2 * Math.sin(2 * phase - 1.4) + 2.4 * Math.sin(time * 2.8));
        turn("UpperArm", -5 * swing);
        turn("Forearm", 6.8 * Math.sin(phase - .8));
        turn("FarUpperArm", 3.8 * swing);
        turn("FarForearm", -3.2 * Math.sin(phase - .55));
        turn("Weapon", -3.8 * Math.sin(phase - .8));
        turn("Quiver", 1.6 * load);
      }
    }
    function pose(p, dt) {
      const {k, name, idle, walk, salute} = p;
      k.setupPose();
      idle.apply(k, -1, age, true, null, 1, S.MixFrom.setup, false, false, false);
      const weight = smooth(walking, 0, .22) * (1 - smooth(stopping, .35, .70));
      if (weight > 0) {
        const t = p.phase + distance * p.secondsPerUnit;
        walk.apply(k, -1, t, true, null, weight, S.MixFrom.current, false, false, false);
        stride(k, name, t, walk.duration, weight * (1 - smooth(stopping, .12, .35)));
      }
      // Take the sword through the crouch and the rebound instead of freezing
      // at its highest key. The scout looks up first, then the staff catches up.
      const warrior = name === "Warrior", hunter = name === "Hunter";
      const u = stopping - (walking > 0 ? .10 : 0) - (warrior ? .045 : hunter ? 0 : .12);
      if (u > 0) {
        const sample = warrior ? u * .77 : hunter ? u : .24 * smooth(u, 0, .32);
        const fade = smooth(u, 0, hunter ? .19 : .17);
        salute.apply(k, -1, sample, false, null, fade, S.MixFrom.current, false, false, false);
        if (p.settle) {
          const settle = walking > 0 ? smooth(stopping, .35, .66) : fade;
          p.settle.apply(k, -1, sample, false, null, settle, S.MixFrom.current, false, false, false);
        } else {
          // Ease the wrist through the bottom of the arc, then let the blade
          // follow the arm into the light without crossing the screen edge.
          const bend = smooth(u, 0, .18) * (1 - smooth(u, .27, .39));
          k.findBone("WalkHand").pose.rotation += 12 * bend;
        }
      }
      k.update(dt);
      k.updateWorldTransform(S.Physics.update);
    }

    const ink = new S.Color();
    function sprite(key, x, y, w, h, degrees, r, g, b, a) {
      ink.set(r * a, g * a, b * a, a);
      renderer.drawTextureRotated(textures[key], x - w / 2, y - h / 2,
        w, h, w / 2, h / 2, degrees, ink);
    }
    function layer(key, y, w, h, speedRatio, origin, top = 0, bottom = 1, tint) {
      // Mirror alternate tiles so even very slow connections never see a seam.
      const start = mod(origin - distance * speedRatio, 2 * w) - 2 * w;
      for (let x = start, u = 0; x < width; x += w, u = 1 - u) {
        if (x + w > 0) renderer.drawTextureUV(textures[key], x, y, w, h, u, bottom, 1-u, top, tint);
      }
    }
    function meadow() {
      // Project the foreground towards the viewer. Keep a level strip under
      // all six feet so each contact travels exactly as far as the road.
      const rows = 120, dy = 436 / rows;
      for (let i = 0; i < rows; i++) {
        const y = 668 - (i + 1) * dy;
        const z = 1 + .0012 * (Math.max(0, 490 - y) - Math.max(0, y - 546));
        const opacity = smooth(i, 0, 7);
        ink.set(opacity, opacity, opacity, opacity);
        layer("Path", y, 1700 * z, dy, z, 390 - 690 * z, i / rows, (i+1) / rows, ink);
      }
    }
    function glint(x, y, size, amount, gold) {
      const d = size * amount * (1 + .09 * Math.sin(age * 29));
      sprite("mist", x, y, d, d, 0, gold ? 1 : .32, .65, gold ? .2 : 1, .46 * amount);
      sprite("star", x, y, d * .60, d * .83, age * (gold ? 29 : -36), 1, .97, .88, amount);
    }
    function render(dt) {
      for (const p of actors) pose(p, dt);
      const push = smooth(stopping, .20, .72);
      const cam = renderer.camera;
      cam.setViewport(width, height);
      cam.zoom = 1 - .069 * push;
      cam.position.x = width / 2 + 5 * push;
      cam.position.y = height / 2 - 22 * push;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(.78, .86, .96, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      renderer.begin();
      renderer.batcher.setBlendMode(S.BlendMode.Normal);
      layer("SunlitMeadow", 790, 2670, 956, .012, -560);
      layer("Far1", 560, 1500, 750, .10, -420);
      layer("Arch", 640, 1000, 278, .30, 60);
      meadow();
      for (let n = 0; n < 2; n++) {
        const x = mod(295 + 825 * n - distance * 1.35, 1650) - 635;
        renderer.drawTextureUV(textures.Banks, x, 326, 635, 203, n ? .505 : 0, 1, n ? 1 : .495, 0);
      }
      renderer.drawTextureUV(textures.dusk, 0, 0, width, 500, 0, 1, 1, 0);
      rain(dt);
      for (const p of actors) {
        sprite("mist", p.x - 5, p.y - 2, 302, 42, 0, .21, .16, .32, .47);
        if (velocity > 0) for (let i = 0; i < 5; i++) {
          const n = i + p.x, a = mod(age * 1.25 + seed(n), 1);
          sprite("mist", p.x - 55 - 140 * a, p.y + 6 + 34 * a * seed(n + 5),
            30 + 95 * a, 20 + 50 * a, 0, .96, .81, .55, .17 * (1-a) * velocity);
        }
      }
      for (const p of actors) renderer.drawSkeleton(p.k);
      const light = smooth(stopping, walking > 0 ? .40 : .19, walking > 0 ? .55 : .37);
      if (light > 0) {
        const sword = actors.find(p => p.name === "Warrior").k.findBone("WalkTip").appliedPose;
        const staff = actors.find(p => p.name === "Mage").k.findBone("Weapon").appliedPose;
        renderer.batcher.setBlendMode(S.BlendMode.Normal);
        glint(sword.worldX, sword.worldY, 152, light, true);
        // ArenaSpineHeroes' crystal landmark in staff-local coordinates.
        glint(staff.worldX + 38 * staff.a + 428 * staff.b,
          staff.worldY + 38 * staff.c + 428 * staff.d, 128, light, false);
      }
      for (let i = 0; i < 24; i++) {
        const a = mod(age * (.16 + .14 * seed(i + 50)) + seed(i), 1);
        const x = 920 - 1100 * a + 46 * Math.sin(age * 2 + i);
        const y = 1270 - 670 * a * (.55 + .63 * seed(i + 70)) - 130 * seed(i + 90)
          + 38 * Math.sin(age * 1.7 + i * 2);
        const d = 12 + 18 * seed(i + 20);
        sprite("petal", x, y, d, d * (.34 + .58 * Math.abs(Math.sin(age*2.6+i))),
          age * 315 * (seed(i+5) - .5) + i*50, 1, i%3 ? .87 : 1, .94, .87);
      }
      renderer.end();
    }

    function run(delay, failed) {
      startRain().catch(() => { /* A missing atlas leaves the ordinary march intact. */ });
      let last = performance.now();
      const start = last + delay;
      function tick(now) {
        if (ended) return;
        try {
          if (gl.isContextLost()) throw new Error("lost");
          const dt = Math.min(.05, Math.max(0, (now - last) / 1000));
          last = now;
          age += dt;
          if (stopping >= 0) stopping += dt;
          else if (now >= start) walking += dt;
          // Integrate this curve once for the road, parallax and all three strides.
          const next = smooth(walking, 0, .22) * (1 - smooth(stopping, 0, .35));
          distance += speed * dt * (velocity + next) / 2;
          velocity = next;
          render(dt);
          frame = requestAnimationFrame(tick);
        } catch (e) { dispose(); failed(e); }
      }
      render(0);
      frame = requestAnimationFrame(tick);
    }
    function resize(pixels, heading) {
      if (Number.isFinite(heading)) titleY = heading;
      if (pixels && canvas.width !== pixels) {
        canvas.width = pixels;
        canvas.height = Math.round(pixels * height / width);
      }
    }
    return {run, render, resize, finish() { stopping = 0; }, dispose};
  }

  if (typeof document !== "undefined") {
    window.createMarch = createMarch;
  } else {
    let scene;
    self.onmessage = async ({data}) => {
      if (data === "dispose") {
        scene?.dispose();
        return self.close();
      }
      if (data === "finish") return scene?.finish();
      if ("width" in data) return scene?.resize(data.width, data.titleY);
      if (!self.requestAnimationFrame || !self.WebGLRenderingContext || !self.createImageBitmap ||
          !self.DecompressionStream) return postMessage("unsupported");
      try {
        const start = performance.now() + data.delay;
        scene = await createMarch(data.canvas, "./");
        scene.resize(data.canvas.width, data.titleY);
        scene.run(Math.max(0, start - performance.now()), () => postMessage("lost"));
        postMessage("ready");
      } catch (error) {
        postMessage(error.message === "unsupported" ? "unsupported" : "failed");
      }
    };
  }
})();
