// Original editable camera study. The orbit follows the crest of a twisted
// signal cable. Each strand and the collars are true three-dimensional meshes.
let render;
export function draw({ canvas, width, height, frame, frames, THREE: T }) {
  if (!render) {
    const renderer = new T.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(width, height, false);
    renderer.setClearColor(0x040813);
    const scene = new T.Scene();
    const camera = new T.PerspectiveCamera(36, width / height, 0.05, 60);
    scene.fog = new T.FogExp2(0x040813, 0.085);
    const cable = new T.Group();
    scene.add(cable);
    const copper = new T.MeshStandardMaterial({
      color: 0xe6965d,
      roughness: 0.27,
      metalness: 0.67,
    });
    const steel = new T.MeshStandardMaterial({ color: 0x446482, roughness: 0.36, metalness: 0.54 });
    const pulse = new T.MeshBasicMaterial({ color: 0x91f7ff });
    const point = (x, phase) => {
      const r = 0.44 + 0.28 * Math.pow(Math.sin(x * 0.84), 2);
      return new T.Vector3(
        x,
        r * Math.cos(x * 1.35 + phase) + 0.44 * Math.sin(x * 0.9),
        r * Math.sin(x * 1.35 + phase),
      );
    };
    const strandCount = 24;
    for (let i = 0; i < strandCount; i++) {
      const path = new T.CatmullRomCurve3(
        Array.from({ length: 121 }, (_, j) =>
          point((j - 60) * 0.115, (i * 2 * Math.PI) / strandCount),
        ),
      );
      const glow = i % 6 === 0;
      const mesh = new T.Mesh(
        new T.TubeGeometry(path, 156, glow ? 0.019 : 0.049, 8),
        glow ? pulse : i % 3 === 0 ? copper : steel,
      );
      cable.add(mesh);
    }
    const collars = [];
    for (const x of [-3.74, 0, 3.74]) {
      for (let j = -1; j <= 1; j++) {
        const ring = new T.Mesh(
          new T.TorusGeometry(0.575, j === 0 ? 0.077 : 0.019, 12, 72),
          j === 0 ? copper : steel,
        );
        ring.rotation.y = Math.PI / 2;
        ring.position.set(x + j * 0.125, 0.44 * Math.sin(x * 0.9), 0);
        collars.push(ring);
        cable.add(ring);
      }
    }
    const light = (color, power, x, y, z) => {
      const source = new T.PointLight(color, power);
      source.position.set(x, y, z);
      scene.add(source);
      return source;
    };
    light(0xffcb91, 72, -2, 3, 2);
    light(0x87ceff, 110, 3, 2, -2);
    light(0xbc7fff, 36, 0, -3, 1);
    scene.add(new T.HemisphereLight(0xc9f3ff, 0x4466a0, 0.8));
    const signal = light(0x35d5ff, 5, 0, 0, 0);
    render = (t) => {
      const u = t * t * (3 - 2 * t);
      const x = -2.15 + 4.3 * u;
      camera.position.set(x - 2.2 + 1.75 * u, 1.42 - 0.9 * u, 3.55 + 0.48 * Math.sin(u * Math.PI));
      camera.lookAt(x, 0.26 * Math.sin(x * 0.9), 0);
      camera.rotateZ(-0.28 + 0.5 * u);
      cable.rotation.x = -0.8 + 1.25 * u;
      signal.position
        .copy(point(x + 0.18, 1.1).applyAxisAngle(new T.Vector3(1, 0, 0), cable.rotation.x))
        .multiplyScalar(1.05);
      renderer.render(scene, camera);
    };
  }
  render(frame / Math.max(1, frames - 1));
}
