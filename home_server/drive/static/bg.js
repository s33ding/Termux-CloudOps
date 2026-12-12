// Animated three.js background for the login screen: a slowly turning wireframe icosahedron inside a
// particle field. It stops rendering while logged in (body.logged-in, set by app.js) and resumes on logout.
import * as THREE from "three";

const canvas = document.getElementById("bg");
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x07090f, 0.035);
const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
camera.position.z = 14;

const core = new THREE.Mesh(
  new THREE.IcosahedronGeometry(4, 1),
  new THREE.MeshBasicMaterial({ color: 0x4fd1c5, wireframe: true, transparent: true, opacity: 0.35 })
);
scene.add(core);

const COUNT = 1500;
const positions = new Float32Array(COUNT * 3);
for (let i = 0; i < COUNT * 3; i++) positions[i] = (Math.random() - 0.5) * 60;
const particlesGeo = new THREE.BufferGeometry();
particlesGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
const particles = new THREE.Points(
  particlesGeo,
  new THREE.PointsMaterial({ color: 0x8a93a8, size: 0.08, transparent: true, opacity: 0.7 })
);
scene.add(particles);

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
  core.rotation.x = t * 0.15;
  core.rotation.y = t * 0.2;
  particles.rotation.y = t * 0.02;
  camera.position.x += (mouse.x * 4 - camera.position.x) * 0.03;
  camera.position.y += (-mouse.y * 4 - camera.position.y) * 0.03;
  camera.lookAt(scene.position);
  renderer.render(scene, camera);
}

const loggedIn = () => document.body.classList.contains("logged-in");
function update() {
  if (loggedIn()) renderer.setAnimationLoop(null);   // no GPU/CPU work behind the file manager
  else if (reduceMotion) frame();
  else renderer.setAnimationLoop(frame);
}
new MutationObserver(update).observe(document.body, { attributes: true, attributeFilter: ["class"] });
update();
