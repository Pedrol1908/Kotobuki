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
    uniform float weight, light;
    uniform vec3 gridX, gridY;
    varying vec2 uv;
    void main() {
      if(light>.5){
        // Nine moving knots, interpolated over the existing 41 x 41 vertices.
        vec2 q=coord*2.;
        vec2 f=clamp(q,0.,1.);
        vec2 g=clamp(q-1.,0.,1.);
        float x=mix(mix(gridX.x,gridX.y,f.y),gridX.z,g.y);
        float y=mix(mix(gridY.x,gridY.y,f.x),gridY.z,g.x);
        vec2 p=vec2(mix(x*f.x,1.,g.x),mix(y*f.y,1.,g.y));
        gl_Position=vec4((p-.5)*vec2(2.06,-2.06),0.,1.);
        uv=coord;
        return;
      }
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
    uniform vec3 palette[9], luminous;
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
    vec3 rowMix(vec3 a, vec3 b, vec3 c, float t) {
      return mix(mix(a,b,smoothstep(0.,.5,t)),c,smoothstep(.5,1.,t));
    }
    float ramp(float d,vec3 thresholds,vec3 stops){
      vec3 x=clamp((vec3(d)-vec3(0.,thresholds.xy))/(thresholds-vec3(0.,thresholds.xy)),0.,1.);
      return mix(mix(mix(stops.x,stops.y,x.x),stops.z,x.y),0.,x.z);
    }
    vec3 flowingLight(){
      vec3 c=rowMix(rowMix(palette[0],palette[1],palette[2],uv.x),
                    rowMix(palette[3],palette[4],palette[5],uv.x),
                    rowMix(palette[6],palette[7],palette[8],uv.x),uv.y);
      c=(mix(vec3(dot(c,vec3(.2126,.7152,.0722))),c,.82)-.5)*1.02+.5;
      vec2 at=vec2(gl_FragCoord.x/size.x,1.-gl_FragCoord.y/size.y);
      vec2 aspect=size/max(size.x,size.y);
      float a=length((at-primary)*aspect)/(.92*breath);
      float b=length((at-secondary)*aspect)/(.82*mix(1.,breath,.55));
      float d=length((at-shadow)*aspect)/.78;
      c+=(1.-c)*luminous*.28*ramp(a,vec3(.28,.60,.86),vec3(.48,.18,.07));
      c+=(1.-c)*mix(vec3(1.),palette[5],min(1.,b/.30))*.22*ramp(b,vec3(.30,.62,.88),vec3(.14,.13,.04));
      return c*(1.-.32*ramp(d,vec3(.34,.66,.88),vec3(.56,.17,.04)));
    }
    void main() {
      if(light>.5){
        gl_FragColor=vec4(flowingLight(),1.);
        return;
      }
      vec2 p = (uv - .5) * size;
      float side = max(size.x, size.y);
      vec3 c = sampleArt(inverseRotate(p, rot0) / length(size) + .5);
      c = layer(c, (inverseRotate(p,rot1) - offset1 * size.x * .5) / side + .5);
      c = layer(c, (inverseRotate(p,rot2) - offset2 * size.x * .5) / side + .5);
      float luminance = dot(c, vec3(.3000488,.5898438,.1100464));
      c = min(vec3(luminance)+(c-luminance)*2.6, vec3(.9951172));
      c = max(c*(1.-scrim)-.02, vec3(0.));
      float brightness = dot(c*c,vec3(.2126,.7152,.0722));
      float excess = max(brightness-.11,0.);
      float mapped = .11+excess/(1.+excess/.04);
      c *= sqrt(min(mapped/max(brightness,.0001),1.));
      gl_FragColor = vec4(clamp(c,.07,.97),1.);
    }`;

  // ArtworkFlowingLightPalette.displayColorsRGB, in row-major order.
  function lightPalette(image) {
    const canvas = document.createElement('canvas');
    const side = 96;
    canvas.width = canvas.height = side;
    const c = canvas.getContext('2d');
    c.imageSmoothingQuality = 'high';
    c.drawImage(image, 0, 0, side, side);
    const bytes = c.getImageData(0, 0, side, side).data;
    const clamp = (x, a, b) => Math.max(a, Math.min(x, b));
    function rgb(h, s, v) {
      return [5, 3, 1].map((n) => {
        const k = (n + h * 6) % 6;
        return v * (1 - s * clamp(Math.min(k, 4 - k), 0, 1));
      });
    }
    const nine = Array.from({ length: 9 }, () => [0, 0, 0]);
    for (let y = 0; y < side; y++)
      for (let x = 0; x < side; x++) {
        const cell = nine[3 * Math.floor(y / 32) + Math.floor(x / 32)];
        for (let i = 0; i < 3; i++) cell[i] += bytes[(y * side + x) * 4 + i] / (255 * 32 * 32);
      }
    const hsv = nine.map(([r, g, b]) => {
      const v = Math.max(r, g, b),
        d = v - Math.min(r, g, b),
        s = v ? d / v : 0;
      const h = !d ? 0 : ((v === r ? (g - b) / d : v === g ? (b - r) / d + 2 : (r - g) / d + 4) / 6 + 1) % 1;
      return { h, s, v, vivid: s * (0.38 + v * 0.62) };
    });
    const anchor = hsv.reduce((a, b) => (a.vivid >= b.vivid ? a : b));
    const average = hsv.reduce((sum, c) => sum + c.v, 0) / 9;
    const levels = [0.34, 0.46, 0.28, 0.27, 0.5, 0.36, 0.17, 0.3, 0.15];
    const saturation = [0.76, 0.64, 0.82, 0.84, 0.66, 0.78, 0.9, 0.8, 0.92];
    const colors = hsv.flatMap(({ h, s, v }, i) => {
      let delta = h - anchor.h;
      if (delta > 0.5) delta -= 1;
      if (delta < -0.5) delta += 1;
      const hue = (anchor.h + (s >= 0.16 && v >= 0.08 ? delta * 0.62 : 0) + 1) % 1;
      const role = 0.16 + (saturation[i] - 0.16) * Math.min(1, anchor.s / 0.34);
      return rgb(
        hue,
        clamp(Math.max(role, s * 0.58 + anchor.s * 0.42), 0.12, 0.96),
        clamp(levels[i] + clamp(v - average, -0.12, 0.12) * 0.24, 0.12, 0.54),
      );
    });
    return { colors, luminous: rgb(anchor.h, anchor.s >= 0.12 ? Math.max(anchor.s, 0.68) : 0.12, 0.9) };
  }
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
    for (const name of 'size weight scrim offset1 offset2 rot0 rot1 rot2 artwork previous blend light primary secondary shadow breath gridX gridY palette luminous'.split(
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
      const palette = lightPalette(image);
      gl.uniform3fv(u.palette, palette.colors);
      gl.uniform3fv(u.luminous, palette.luminous);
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
      const intensity = motionIntensity();
      function rotation(uniform, seconds, offset, x, y) {
        const period = (seconds * 0.5) / intensity;
        const a = ((t % period) * 2 * Math.PI) / period;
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
        const position = motion.reduce.matches ? 0 : audio.currentTime;
        const meshPhase = position * (0.4 + intensity * 0.15);
        const knot = (n, scale) =>
          Math.max(
            0.16,
            Math.min(0.84, 0.5 + channels[n](meshPhase) * scale * Math.min(intensity * 1.25, 1.75)),
          );
        gl.uniform3f(u.gridX, knot(0, 0.14), knot(2, 0.18), knot(5, 0.15));
        gl.uniform3f(u.gridY, knot(1, 0.13), knot(3, 0.18), knot(4, 0.14));
        const channel = (n) => channels[n](position * (0.36 + intensity * 0.12));
        const travel = Math.min(intensity * 2, 2.4);
        gl.uniform2f(u.primary, 0.5 + channel(6) * 0.3 * travel, 0.38 + channel(7) * 0.22 * travel);
        gl.uniform2f(u.secondary, 0.5 + channel(8) * 0.31 * travel, 0.62 + channel(9) * 0.23 * travel);
        gl.uniform2f(u.shadow, 0.5 + channel(10) * 0.34 * travel, 0.52 + channel(11) * 0.27 * travel);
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
  let lowPower = false,
    songID;
  const motionIntensity = () => Math.max(0.4, Math.min(1.4, Number(prefs.backgroundMotion) || 1));
  function setLowPower(enabled) {
    if (lowPower === !!enabled) return;
    lowPower = !!enabled;
    resize();
  }
  function budget(
    style = prefs.backdrop,
    quality = prefs.backgroundQuality,
    saver = lowPower,
    beat = prefs.beat,
  ) {
    const light = style === 'light',
      low = quality === 'low' || (quality === 'automatic' && saver);
    const limit = quality === 'high' ? Infinity : light ? (low ? 320 : 512) : low ? 640 : 960;
    const hz = light
      ? low || saver
        ? 15
        : beat || quality === 'high'
          ? 30
          : 20
      : low || saver
        ? 20
        : quality === 'high'
          ? 60
          : 30;
    return { limit, hz };
  }
  function resize() {
    if (!immersiveOpen || !renderer) return;
    const scale = Math.min(devicePixelRatio, budget().limit / Math.max(innerWidth, innerHeight));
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
    vignette.style.opacity = prefs.beat && active && prefs.backdrop === 'light' ? 1 : 0;
    if (!active || !prefs.beat) vignette.style.setProperty('--pulse', '0');
    if (!yes && loaded && renderer) renderer.draw(elapsed, performance.now() + 500);
  }
  async function change(src) {
    if (!immersiveOpen) return;
    const id = ++generation;
    root.style.setProperty('--motion-intensity', motionIntensity());
    if (!channels || songID !== nowTrack()?.id) {
      songID = nowTrack()?.id;
      channels = lightChannels(songID);
    }
    playing(!audio.paused);
    if (source !== src) {
      source = src;
      lyricStage.sampleAccent(null);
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
      if (delta < 850 / budget().hz) return;
      elapsed += Math.min(0.1, delta / 1000);
    }
    previousTime = now;
    if (renderer && loaded) renderer.draw(elapsed, now);
    if (prefs.beat && prefs.backdrop === 'light')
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
  return { change, stop, playing, frame, resize, budget, setLowPower, lightPalette };
})();
