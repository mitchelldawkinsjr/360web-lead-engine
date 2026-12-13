// A worker that holds a large external buffer: used to prove the RSS kill.
const kept = Buffer.alloc(400 * 1024 * 1024, 1);
for (let offset = 0; offset < kept.byteLength; offset += 4096) kept[offset] = 1;
setInterval(() => {
  kept[0] = 1;
}, 1000);
