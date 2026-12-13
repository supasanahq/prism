// Current. An original glass fibre cross-section, animated by a travelling wave.
let pipeline, buffer, bindings;
export function draw({ device, texture, format, width, height, frame, frames }) {
  if (!pipeline) {
    const module = device.createShaderModule({
      code: `
      @group(0) @binding(0) var<uniform> shot: vec4f;
      @vertex fn vs(@builtin(vertex_index) n: u32) -> @builtin(position) vec4f {
        let v = array(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3));
        return vec4f(v[n],0,1);
      }
      @fragment fn fs(@builtin(position) px: vec4f) -> @location(0) vec4f {
        let uv = (px.xy - shot.xy * 0.5) / shot.y;
        let t = shot.z * 6.283185;
        var col = vec3f(0.008,0.023,0.056);
        for (var i = 0; i < 30; i++) {
          let s = f32(i)/30.0;
          let q = uv - vec2f(0.12*cos(5.0*s+t),0.07*sin(8.0*s-t));
          let a = atan2(q.y,q.x);
          let r = length(q);
          let d = abs(r - 0.16 - 0.29*s - 0.045*sin(a*3.0+6.0*s-t));
          let spark = pow(max(0.0,cos(a - t + 3.2*s)),18.0);
          let hue = mix(vec3f(0.08,0.6,1),vec3f(1,0.32,0.08),s*s);
          let w = 1.0/shot.y;
          col += (hue*(0.33+spark)+vec3f(spark))*w*w/(d*d+w*w);
          col += hue*0.145*spark*exp(-48.0*d);
        }
        return vec4f(1.0-exp(-col),1);
      }
    `,
    });
    pipeline = device.createRenderPipeline({
      layout: "auto",
      vertex: { module, entryPoint: "vs" },
      fragment: { module, entryPoint: "fs", targets: [{ format }] },
    });
    buffer = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    bindings = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer } }],
    });
  }
  device.queue.writeBuffer(buffer, 0, new Float32Array([width, height, frame / frames, 0]));
  const encoder = device.createCommandEncoder();
  const pass = encoder.beginRenderPass({
    colorAttachments: [
      { view: texture.createView(), clearValue: [0, 0, 0, 1], loadOp: "clear", storeOp: "store" },
    ],
  });
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, bindings);
  pass.draw(3);
  pass.end();
  device.queue.submit([encoder.finish()]);
}
