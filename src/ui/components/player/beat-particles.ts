type Spark = { x: number; y: number; vx: number; vy: number; life: number; age: number; size: number };

export function createBeatParticles(root: HTMLElement, canvas: HTMLCanvasElement) {
  let particles: Spark[] = [], lastBeat = 0, blank = true;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const accentColor = () => {
    const styles = getComputedStyle(root);
    return styles.getPropertyValue('--color-accent').trim() || styles.getPropertyValue('--color-text').trim();
  };
  let accent = accentColor();
  function spawn(strength: number) {
    const art = document.querySelector<HTMLElement>('[data-testid="player"] [data-testid="track-artwork"]'); if (!art) return;
    const box = art.getBoundingClientRect(), frameBox = root.getBoundingClientRect();
    const cx = box.left + box.width / 2 - frameBox.left, cy = box.top + box.height / 2 - frameBox.top, radius = box.width / 2;
    const count = Math.min(26, 6 + Math.round(strength * 30));
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2, speed = 90 + Math.random() * 220 * (.6 + strength);
      // Start on the cover's edge (a rounded square): stretch the unit circle towards the square.
      const dx = Math.cos(angle), dy = Math.sin(angle), edge = radius / Math.max(Math.abs(dx), Math.abs(dy), .75);
      particles.push({ x: cx + dx * edge, y: cy + dy * edge, vx: dx * speed, vy: dy * speed, life: .55 + Math.random() * .6, age: 0, size: 1 + Math.random() * 2.2 });
    }
    if (particles.length > 220) particles.splice(0, particles.length - 220);
  }
  /** Sparks flying in all directions from one point. */
  function burst(x: number, y: number) {
    for (let i = 0; i < 90; i++) {
      const angle = Math.random() * Math.PI * 2, speed = 60 + Math.random() * Math.random() * 520, dx = Math.cos(angle), dy = Math.sin(angle), start = Math.random() * 14;
      particles.push({ x: x + dx * start, y: y + dy * start, vx: dx * speed, vy: dy * speed, life: .5 + Math.random() * .7, age: 0, size: 1 + Math.random() * 2.6 });
    }
  }
  function draw(dt: number) {
    if (blank && !particles.length) return;
    const w = Math.round(canvas.clientWidth * ratio), h = Math.round(canvas.clientHeight * ratio);
    if (canvas.width !== w) canvas.width = w; if (canvas.height !== h) canvas.height = h;
    const context = canvas.getContext('2d'); if (!context) return;
    context.setTransform(1, 0, 0, 1, 0, 0); context.clearRect(0, 0, w, h);
    blank = !particles.length; if (blank) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0); context.globalCompositeOperation = 'lighter'; context.fillStyle = accent;
    particles = particles.filter(spark => {
      spark.age += dt; if (spark.age >= spark.life) return false;
      const drag = Math.exp(-2.2 * dt); spark.vx *= drag; spark.vy *= drag; spark.x += spark.vx * dt; spark.y += spark.vy * dt;
      const t = spark.age / spark.life; context.globalAlpha = (1 - t) * (1 - t) * .9;
      context.beginPath(); context.arc(spark.x, spark.y, spark.size * (1 - t * .5), 0, Math.PI * 2); context.fill();
      return true;
    });
    context.globalAlpha = 1; context.globalCompositeOperation = 'source-over';
  }
  return {
    kick(now: number, strength: number) {
      if (strength <= .1 || now - lastBeat <= 230) return false;
      lastBeat = now;
      spawn(Math.min(1, strength * 2.5));
      return true;
    },
    burst, draw,
    refreshColor() { accent = accentColor(); },
    get count() { return particles.length; },
  };
}
