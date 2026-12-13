'use strict';

// WebGL port of MeloXDesktop/Features/Player/Background/AppleMusicBackdrop.
// Rasterizing the original two 41x41 grids directly gives the interpolated
// inverse UV field in hardware without a CPU reconstruction of the atlas.
const backdrop = (() => {
  const root = $('#backdrop'),
    canvas = $('#mesh'),
    ambient = $('#ambient'),
    vignette = $('#vignette');
  const vertex = `
    attribute vec2 start, end, coord;
    uniform float weight;
    varying vec2 uv;
    void main() {
      gl_Position = vec4(mix(start, end, weight), 0., 1.);
      uv = (coord - .5) * .8 + .5;
    }`;
  const fragment = `
    precision highp float;
    uniform sampler2D artwork, previous;
    uniform vec2 size, offset1, offset2, rot0, rot1, rot2;
    uniform float scrim, blend, light;
    uniform vec2 primary, secondary, shadow;
    uniform float breath;
    varying vec2 uv;
    vec2 inverseRotate(vec2 p, vec2 r) {
      return vec2(dot(p,r), p.y*r.x - p.x*r.y);
    }
    vec3 sampleArt(vec2 p) {
      vec3 current = texture2D(artwork, p).rgb;
      if (blend >= 1.) return current;
      return mix(texture2D(previous, p).rgb, current, blend);
    }
    vec3 layer(vec3 base, vec2 p) {
      vec2 edge = min(p, 1.-p);
      float a = smoothstep(0., .12, min(edge.x,edge.y));
      return a > 0. ? mix(base, sampleArt(p), a) : base;
    }
    void main() {
      vec2 p = (uv - .5) * size;
      float side = max(size.x, size.y);
      vec3 c = sampleArt(inverseRotate(p, rot0) / length(size) + .5);
      c = layer(c, (inverseRotate(p,rot1) - offset1 * size.x * .5) / side + .5);
      c = layer(c, (inverseRotate(p,rot2) - offset2 * size.x * .5) / side + .5);
      float luminance = dot(c, vec3(.3000488,.5898438,.1100464));
      c = min(vec3(luminance)+(c-luminance)*2.6, vec3(.9951172));
      c = max(c*(1.-scrim)-.02, vec3(0.));
      if (light > 0.5) {
        vec2 at = vec2(gl_FragCoord.x/size.x, 1.-gl_FragCoord.y/size.y);
        vec2 aspect = size/side;
        float a = 1.-smoothstep(0.,.86,length((at-primary)*aspect)/(.92*breath));
        float b = 1.-smoothstep(0.,.88,length((at-secondary)*aspect)/(.82*breath));
        float d = 1.-smoothstep(0.,.88,length((at-shadow)*aspect)/.78);
        c = (c + (1.-c)*(.1344*a*sampleArt(primary)+.0308*b))*(1.-.1792*d);
      }
      float brightness = dot(c*c,vec3(.2126,.7152,.0722));
      float excess = max(brightness-.11,0.);
      float mapped = .11+excess/(1.+excess/.04);
      c *= sqrt(min(mapped/max(brightness,.0001),1.));
      gl_FragColor = vec4(clamp(c,.07,.97),1.);
    }`;

  function createRenderer(meshes) {
    const gl = canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      powerPreference: 'low-power',
    });
    if (!gl) throw Error('WebGL unavailable');
    const program = gl.createProgram();
    for (const [kind, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ]) {
      const shader = gl.createShader(kind);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    const u = {};
    for (const name of 'size weight scrim offset1 offset2 rot0 rot1 rot2 artwork previous blend light primary secondary shadow breath'.split(
      ' ',
    ))
      u[name] = gl.getUniformLocation(program, name);
    function buffer(type, data) {
      gl.bindBuffer(type, gl.createBuffer());
      gl.bufferData(type, data, gl.STATIC_DRAW);
    }
    function attribute(name, offset) {
      const id = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(id);
      gl.vertexAttribPointer(id, 2, gl.FLOAT, false, 0, offset);
    }
    const points = 41 * 41;
    if (meshes.length !== 5 * points * 4) throw Error('Invalid mesh data');
    const indices = [],
      coords = [];
    for (let y = 0; y <= 40; y++)
      for (let x = 0; x <= 40; x++) {
        coords.push(x / 40, y / 40);
        const i = y * 41 + x;
        if (x < 40 && y < 40) indices.push(i, i + 42, i + 41, i, i + 1, i + 42);
      }
    buffer(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices));
    buffer(gl.ARRAY_BUFFER, new Float32Array(coords));
    attribute('coord', 0);
    buffer(gl.ARRAY_BUFFER, meshes);
    const pair = Math.floor(Math.random() * 5) * points * 16;
    attribute('start', pair);
    attribute('end', pair + points * 8);
    let current, old, fadeStart;
    function texture(image) {
      // Blur a small square once per decoded cover, never the live window.
      const baked = document.createElement('canvas');
      baked.width = baked.height = 300;
      const ctx = baked.getContext('2d');
      const sigma =
        (Math.hypot(innerWidth, innerHeight) * 0.045394707 * 300) / Math.max(innerWidth, innerHeight);
      const radius = Math.max(4, Math.round(sigma / 4) * 4);
      ctx.filter = 'blur(' + radius + 'px)';
      ctx.drawImage(image, -radius * 2, -radius * 2, 300 + radius * 4, 300 + radius * 4);
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, baked);
      if (old) gl.deleteTexture(old);
      old = current;
      current = tex;
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, old || current);
      gl.uniform1i(u.previous, 1);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, current);
      gl.uniform1i(u.artwork, 0);
      fadeStart = old && !motion.reduce.matches && !audio.paused ? performance.now() : -1000;
    }
    function draw(t, now) {
      if (!current) return;
      const width = canvas.width,
        height = canvas.height;
      gl.viewport(0, 0, width, height);
      gl.uniform2f(u.size, width, height);
      gl.uniform1f(u.blend, Math.min(1, Math.max(0, (now - fadeStart) / 500)));
      const progress = Math.min(1, Math.max(0, (innerWidth - 400) / 400));
      gl.uniform1f(u.scrim, 0.7 - 0.4 * progress);
      const period = Math.min(10, 10.5 - 9 * progress);
      const cycle = (t / period) % 2;
      const phase = cycle < 1 ? Math.abs(cycle - 0.5) : 1 - Math.abs(cycle - 1.5);
      gl.uniform1f(u.weight, phase * phase * (3 - 2 * phase));
      function rotation(uniform, seconds, offset, x, y) {
        const a = ((t % (seconds / 2)) * 4 * Math.PI) / seconds;
        gl.uniform2f(uniform, Math.cos(2 * a), Math.sin(2 * a));
        if (offset)
          gl.uniform2f(offset, x * Math.cos(a) + y * Math.sin(a), y * Math.cos(a) - x * Math.sin(a));
      }
      rotation(u.rot0, 120);
      rotation(u.rot1, 90, u.offset1, -0.5, -0.7);
      rotation(u.rot2, 70, u.offset2, -0.95, 0.7);
      const light = prefs.backdrop === 'light';
      gl.uniform1f(u.light, +light);
      if (light) {
        const channel = (n) => channels[n](t * 0.48);
        gl.uniform2f(u.primary, 0.5 + channel(6) * 0.6, 0.38 + channel(7) * 0.44);
        gl.uniform2f(u.secondary, 0.5 + channel(8) * 0.62, 0.62 + channel(9) * 0.46);
        gl.uniform2f(u.shadow, 0.5 + channel(10) * 0.68, 0.52 + channel(11) * 0.54);
        gl.uniform1f(u.breath, 1 + channel(12) * 0.1);
      }
      gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
      // Read back test pixels in this draw, before the compositor discards the buffer.
      if (isTest) canvas.dispatchEvent(new Event('meshdraw'));
    }
    return { texture, draw };
  }

  // DesktopFlowingLightMotionField uses song-seeded phase and frequency
  // coefficients. Only compute the integer hash when the track changes.
  function lightChannels(id) {
    const seed = BigInt(Number.isSafeInteger(id) ? id : 0);
    const u64 = (x) => BigInt.asUintN(64, x);
    const rand = (n) => {
      let v = u64(seed + BigInt(n) * 0x9e3779b97f4a7c15n);
      v = u64((v ^ (v >> 30n)) * 0xbf58476d1ce4e5b9n);
      v = u64((v ^ (v >> 27n)) * 0x94d049bb133111ebn);
      return Number((v ^ (v >> 31n)) & 0x1fffffffffffffn) / 0x1fffffffffffff;
    };
    return Array.from({ length: 13 }, (_, n) => {
      const r = (x) => rand(7 * n + x),
        tau = Math.PI * 2;
      const a = 0.42 + r(0) * 0.24,
        b = 0.83 + r(1) * 0.38,
        c = 1.37 + r(2) * 0.54;
      const p = r(3) * tau,
        q = r(4) * tau,
        s = r(5) * tau;
      return (t) => Math.sin(t * a + p) * 0.54 + Math.sin(t * b + q) * 0.29 + Math.cos(t * c + s) * 0.17;
    });
  }
  let renderer,
    geometry,
    channels,
    previousTime,
    elapsed = 0,
    generation = 0,
    source = '',
    loaded = '',
    active = false;
  function resize() {
    if (!immersiveOpen || !renderer) return;
    const scale = Math.min(devicePixelRatio, 960 / Math.max(innerWidth, innerHeight));
    const width = Math.ceil(innerWidth * scale),
      height = Math.ceil(innerHeight * scale);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    renderer.draw(elapsed, performance.now());
  }
  function playing(yes) {
    previousTime = undefined;
    active = yes && immersiveOpen && prefs.blur && prefs.backdrop !== 'still' && !motion.reduce.matches;
    root.classList.toggle('flowing', active);
    vignette.style.opacity = prefs.beat && prefs.blur && prefs.backdrop !== 'still' ? 1 : 0;
    if (!active || !prefs.beat) vignette.style.setProperty('--pulse', '0');
    if (!yes && loaded && renderer) renderer.draw(elapsed, performance.now() + 500);
  }
  async function change(src) {
    if (!immersiveOpen) return;
    const id = ++generation;
    playing(!audio.paused);
    if (source !== src) {
      source = src;
      lyricStage.sampleAccent(null);
      channels = lightChannels(nowTrack()?.id);
      ambient.style.backgroundImage = 'url(' + JSON.stringify(src) + ')';
    }
    if (prefs.backdrop === 'still' || !prefs.blur) {
      root.dataset.renderer = 'still';
      return;
    }
    if (loaded === src && renderer) {
      root.dataset.renderer = 'mesh';
      resize();
      return;
    }
    // The first WebGL context and shader link can stall the UI for much
    // of the 300 ms sheet transition. Decode in parallel, then initialize
    // after the slide. The single ambient cover remains visible meanwhile.
    const opening =
      !renderer &&
      $('#immersive')
        .getAnimations()
        .find((a) => a.id === 'layer');
    if (!loaded) root.dataset.renderer = opening ? 'still' : 'layers';
    try {
      geometry ??= fetch('meshes.bin')
        .then((r) => r.arrayBuffer())
        .then((buf) => new Float32Array(buf));
      const img = new Image();
      img.crossOrigin = 'anonymous';
      // A WebGL texture must be origin-clean. The existing media bridge
      // restricts hosts and validates redirects for remote album covers.
      img.src = src.startsWith('https:') ? 'stream?url=' + encodeURIComponent(src) : src;
      const [meshes] = await Promise.all([
        geometry,
        img.decode().catch(async () => {
          if (!src.startsWith('https:')) throw Error('Image decode');
          img.src = src;
          await img.decode();
        }),
      ]);
      if (id !== generation || !immersiveOpen) return;
      if (opening) {
        await opening.finished.catch(() => {});
        if (id !== generation || !immersiveOpen) return;
      }
      lyricStage.sampleAccent(img);
      renderer ??= createRenderer(meshes);
      renderer.texture(img);
      loaded = src;
      resize();
      root.dataset.renderer = 'mesh';
    } catch {
      if (id === generation) {
        root.dataset.renderer = 'layers';
        loaded = '';
      }
    }
  }
  function stop() {
    generation++;
    playing(false);
  }
  function frame(now) {
    if (!active || !immersiveOpen || document.hidden || isMini() || lyricStage.opaque) return;
    if (previousTime != null) {
      const delta = now - previousTime;
      if (delta < 850 / 60) return;
      elapsed += Math.min(0.1, delta / 1000);
    }
    previousTime = now;
    if (renderer && loaded) renderer.draw(elapsed, now);
    if (prefs.beat)
      vignette.style.setProperty('--pulse', beatNet.pulse(autoMix.analysis, audio.currentTime).toFixed(4));
  }
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    root.dataset.renderer = 'layers';
    renderer = null;
    loaded = '';
  });
  canvas.addEventListener('webglcontextrestored', () => change(source));
  document.addEventListener('visibilitychange', () => {
    previousTime = undefined;
  });
  motion.reduce.addEventListener('change', () => {
    if (immersiveOpen) playing(!audio.paused);
  });
  return { change, stop, playing, frame, resize };
})();
