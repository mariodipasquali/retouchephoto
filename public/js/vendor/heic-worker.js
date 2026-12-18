importScripts('libheif.js');

let L = null;
let errBuf = 0, handleBuf = 0, imgBuf = 0, strideBuf = 0;

function lib() {
  if (!L) {
    L = libheif();
    errBuf = L._malloc(16);
    handleBuf = L._malloc(8);
    imgBuf = L._malloc(8);
    strideBuf = L._malloc(8);
  }
  return L;
}

function errInfo() {
  const code = L.HEAP32[errBuf >> 2];
  let msg = '';
  const mp = L.HEAP32[(errBuf + 8) >> 2];
  if (mp) for (let i = 0; L.HEAPU8[mp + i]; i++) msg += String.fromCharCode(L.HEAPU8[mp + i]);
  return { code, msg };
}

function cleanup(ctx, ptr, handle, img) {
  if (img) L._heif_image_release(img);
  if (handle) L._heif_image_handle_release(handle);
  if (ctx) L.heif_context_free(ctx);
  if (ptr) L._free(ptr);
}

self.onmessage = (e) => {
  const { id, bytes } = e.data;
  const finish = (payload, transfer) => (transfer ? self.postMessage(Object.assign({ id }, payload), transfer) : self.postMessage(Object.assign({ id }, payload)));
  let ctx = null, ptr = 0, handle = 0, img = 0;
  try {
    lib();
    const data = new Uint8Array(bytes);
    ptr = L._malloc(data.length);
    L.HEAPU8.set(data, ptr);
    ctx = L.heif_context_alloc();
    L._heif_context_read_from_memory(errBuf, ctx, ptr, data.length, 0);
    let ei = errInfo();
    if (ei.code !== 0) {
      cleanup(ctx, ptr, handle, img);
      finish({ error: { kind: 'invalid', code: ei.code, msg: ei.msg } });
      return;
    }
    L._heif_context_get_primary_image_handle(errBuf, ctx, handleBuf);
    ei = errInfo();
    if (ei.code !== 0) {
      cleanup(ctx, ptr, handle, img);
      finish({ error: { kind: 'invalid', code: ei.code, msg: ei.msg } });
      return;
    }
    handle = L.HEAP32[handleBuf >> 2];
    const w = L._heif_image_handle_get_width(handle);
    const h = L._heif_image_handle_get_height(handle);
    if (!w || !h) {
      cleanup(ctx, ptr, handle, img);
      finish({ error: { kind: 'invalid', code: 0, msg: 'dimensions invalides' } });
      return;
    }
    L._heif_decode_image(errBuf, handle, imgBuf, L.heif_colorspace_RGB.value, L.heif_chroma_interleaved_RGBA.value, 0);
    ei = errInfo();
    if (ei.code !== 0) {
      cleanup(ctx, ptr, handle, img);
      finish({ error: { kind: /av1|dav1d/i.test(ei.msg) ? 'avif' : 'decode', code: ei.code, msg: ei.msg } });
      return;
    }
    img = L.HEAP32[imgBuf >> 2];
    const plane = L._heif_image_get_plane_readonly(img, L.heif_channel_interleaved.value, strideBuf);
    const stride = L.HEAP32[strideBuf >> 2];
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) rgba.set(L.HEAPU8.subarray(plane + y * stride, plane + y * stride + w * 4), y * w * 4);
    cleanup(ctx, ptr, handle, img);
    finish({ rgba: rgba.buffer, w, h }, [rgba.buffer]);
  } catch (err) {
    cleanup(ctx, ptr, handle, img);
    finish({ error: { kind: 'exception', code: 0, msg: String((err && err.message) || err) } });
  }
};
