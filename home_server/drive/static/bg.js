// Login-screen background: a slowly turning green wireframe icosahedron, particles, a grid floor
// and a radar pulse. Desktop only: phones/touch devices and small screens skip it entirely
// (three.js is not even downloaded) and keep the plain black CSS background.
// It also stops rendering while logged in (body.logged-in, set by app.js) and resumes on logout.
const phone = matchMedia("(pointer: coarse), (max-width: 700px)").matches;
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const lowPower = (navigator.hardwareConcurrency || 8) <= 2 || navigator.connection?.saveData;

if (!phone && !lowPower) {
  const THREE = await import("three");
  const canvas = document.getElementById("bg");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x000000, 0.055);
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
  camera.position.z = 14;

  const core = new THREE.Mesh(
    new THREE.IcosahedronGeometry(4, 1),
    new THREE.MeshBasicMaterial({ color: 0x39ff7a, wireframe: true, transparent: true, opacity: 0.18 })
  );
  scene.add(core);

  const COUNT = 1200;
  const positions = new Float32Array(COUNT * 3);
  for (let i = 0; i < COUNT * 3; i++) positions[i] = (Math.random() - 0.5) * 60;
  const particlesGeo = new THREE.BufferGeometry();
  particlesGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const particles = new THREE.Points(
    particlesGeo,
    new THREE.PointsMaterial({ color: 0x1f8a45, size: 0.06, transparent: true, opacity: 0.45 })
  );
  scene.add(particles);

  // Tactical grid floor and a radar ring around the core
  const grid = new THREE.GridHelper(80, 40, 0x145a2a, 0x06180c);
  grid.position.y = -6;
  grid.material.transparent = true;
  grid.material.opacity = 0.3;
  scene.add(grid);
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(5.6, 5.7, 96),
    new THREE.MeshBasicMaterial({ color: 0x39ff7a, transparent: true, opacity: 0.25, side: THREE.DoubleSide })
  );
  scene.add(ring);

  const mouse = { x: 0, y: 0 };
  addEventListener("pointermove", (e) => {
    mouse.x = e.clientX / innerWidth - 0.5;
    mouse.y = e.clientY / innerHeight - 0.5;
  });

  function resize() {
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  }
  addEventListener("resize", resize);
  resize();

  const clock = new THREE.Clock();
  function frame() {
    const t = clock.getElapsedTime();
    core.rotation.x = t * 0.04;
    core.rotation.y = t * 0.06;
    particles.rotation.y = t * 0.006;
    grid.position.z = (t * 0.3) % 2;                    // slow forward motion over the grid
    ring.scale.setScalar(1 + ((t * 0.12) % 1) * 0.6);   // radar pulse, one every ~8 s
    ring.material.opacity = 0.25 * (1 - ((t * 0.12) % 1));
    camera.position.x += (mouse.x * 3 - camera.position.x) * 0.01;
    camera.position.y += (-mouse.y * 3 - camera.position.y) * 0.01;
    camera.lookAt(scene.position);
    renderer.render(scene, camera);
  }

  const loggedIn = () => document.body.classList.contains("logged-in");
  function update() {
    if (loggedIn() || document.hidden) renderer.setAnimationLoop(null);   // no GPU work when not visible
    else if (reduceMotion) frame();
    else renderer.setAnimationLoop(frame);
  }
  new MutationObserver(update).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  document.addEventListener("visibilitychange", update);
  update();
} else {
  document.getElementById("bg").remove();
}
