// OpenGL ES 3.0 over WebGL 2: every GL function `j3.game.glProc` can ask for, with C's argument types. GL names are
// small ints here and objects there, so each kind has a table. Signatures: `wrap` in `j3sys.js`.
import { M } from "./j3sys.js";
const N = Number;

/** GL functions by name, `[signature, function]`, over the WebGL 2 context `gl`. */
export function makeGl(gl) {
    const exts = [];
    for (const e of ["EXT_color_buffer_float", "EXT_color_buffer_half_float", "EXT_float_blend", "OES_texture_float_linear", "EXT_texture_filter_anisotropic"]) {
        if (gl.getExtension(e)) exts.push("GL_" + e); // WebGL turns an extension on when it is asked for
    }
    // tables of objects by name; 0 is "none"
    const kinds = { Buffer: [null], Texture: [null], Framebuffer: [null], Renderbuffer: [null], VertexArray: [null], Query: [null], Shader: [null], Program: [null] };
    const add = (k, o) => { o.j3 = kinds[k].length; kinds[k].push(o); return o.j3; };
    const gen = k => (n, p) => { for (let i = 0; i < n; i++) M.i32(N(p) + i * 4, add(k, gl["create" + k]())); };
    const del = k => (n, p) => {
        for (let i = 0; i < n; i++) {
            const id = M.dv.getInt32(N(p) + i * 4, true), o = kinds[k][id];
            if (id && o) { gl["delete" + k](o); kinds[k][id] = null; }
        }
    };
    const get = (k, id) => kinds[k][id] ?? null;
    let prog = null; // the program in use: uniform locations are per program
    const loc = i => prog && i >= 0 ? prog.locs[i] : null;

    /** A typed view of memory at `p` for pixels of `type`, to the end of memory; null for a null pointer. */
    const view = (type, p) => {
        p = N(p);
        if (!p) return null;
        const b = M.mem.buffer;
        switch (type) {
            case 0x1401: return M.u8.subarray(p);
            case 0x1400: return new Int8Array(b, p);
            case 0x1402: return new Int16Array(b, p, Math.floor((b.byteLength - p) / 2));
            case 0x1403: case 0x140B: case 0x8363: case 0x8033: case 0x8034: return new Uint16Array(b, p, Math.floor((b.byteLength - p) / 2));
            case 0x1404: return new Int32Array(b, p, Math.floor((b.byteLength - p) / 4));
            case 0x1406: return new Float32Array(b, p, Math.floor((b.byteLength - p) / 4));
            default: return new Uint32Array(b, p, Math.floor((b.byteLength - p) / 4));
        }
    };
    const f32s = (p, n) => new Float32Array(M.mem.buffer, N(p), n);
    /** Write what `getParameter` gave at `p`, with `put` (an int or a float at a time). */
    const param = (v, p, put) => {
        if (v === null || v === undefined) v = 0;
        if (typeof v === "object") v = v.j3 ?? v;
        if (typeof v === "object") for (let i = 0; i < v.length; i++) put(N(p) + i * 4, N(v[i])); else put(p, N(v));
    };
    const strs = new Map();
    const str = (name, s) => { if (!strs.has(name)) strs.set(name, M.cstr(s)); return strs.get(name); };
    const log = (s, cap, len, p) => { const n = Math.min(M.put(p, s ?? "", cap), Math.max(cap - 1, 0)); M.i32(len, n); };
    const shaderParam = (o, k, text) => k === 0x8B84 ? (text ? text.length + 1 : 0) : N(o);

    return {
        glActiveTexture: ["vi", t => gl.activeTexture(t)],
        glAttachShader: ["vii", (p, s) => gl.attachShader(get("Program", p), get("Shader", s))],
        glBeginQuery: ["vii", (t, q) => gl.beginQuery(t, get("Query", q))],
        glBindBuffer: ["vii", (t, b) => gl.bindBuffer(t, get("Buffer", b))],
        glBindBufferBase: ["viii", (t, i, b) => gl.bindBufferBase(t, i, get("Buffer", b))],
        glBindFramebuffer: ["vii", (t, f) => gl.bindFramebuffer(t, get("Framebuffer", f))],
        glBindRenderbuffer: ["vii", (t, r) => gl.bindRenderbuffer(t, get("Renderbuffer", r))],
        glBindTexture: ["vii", (t, x) => gl.bindTexture(t, get("Texture", x))],
        glBindVertexArray: ["vi", v => gl.bindVertexArray(get("VertexArray", v))],
        glBlendEquation: ["vi", m => gl.blendEquation(m)],
        glBlendEquationSeparate: ["vii", (a, b) => gl.blendEquationSeparate(a, b)],
        glBlendFunc: ["vii", (a, b) => gl.blendFunc(a, b)],
        glBlendFuncSeparate: ["viiii", (a, b, c, d) => gl.blendFuncSeparate(a, b, c, d)],
        glBlitFramebuffer: ["viiiiiiiiii", (...a) => gl.blitFramebuffer(...a)],
        glBufferData: ["vijji", (t, n, p, u) => p ? gl.bufferData(t, M.u8, u, N(p), N(n)) : gl.bufferData(t, N(n), u)],
        glBufferSubData: ["vijjj", (t, off, n, p) => gl.bufferSubData(t, N(off), M.u8, N(p), N(n))],
        glCheckFramebufferStatus: ["ii", t => gl.checkFramebufferStatus(t)],
        glClear: ["vi", m => gl.clear(m)],
        glClearColor: ["vffff", (r, g, b, a) => gl.clearColor(r, g, b, a)],
        glClearDepthf: ["vf", d => gl.clearDepth(d)],
        glClearStencil: ["vi", s => gl.clearStencil(s)],
        // no fences: the browser paces frames itself (`glFenceSync` gives 0, which `j3.game` takes as "none")
        glClientWaitSync: ["ijij", () => 0x911A],
        glColorMask: ["viiii", (r, g, b, a) => gl.colorMask(r, g, b, a)],
        glCompileShader: ["vi", s => gl.compileShader(get("Shader", s))],
        glCopyTexImage2D: ["viiiiiiii", (...a) => gl.copyTexImage2D(...a)],
        glCopyTexSubImage2D: ["viiiiiiii", (...a) => gl.copyTexSubImage2D(...a)],
        glCreateProgram: ["i", () => { const p = gl.createProgram(); p.locs = []; p.names = new Map(); return add("Program", p); }],
        glCreateShader: ["ii", t => add("Shader", gl.createShader(t))],
        glCullFace: ["vi", m => gl.cullFace(m)],
        glDeleteBuffers: ["vij", del("Buffer")],
        glDeleteFramebuffers: ["vij", del("Framebuffer")],
        glDeleteProgram: ["vi", p => { gl.deleteProgram(get("Program", p)); if (p) kinds.Program[p] = null; }],
        glDeleteQueries: ["vij", del("Query")],
        glDeleteRenderbuffers: ["vij", del("Renderbuffer")],
        glDeleteShader: ["vi", s => { gl.deleteShader(get("Shader", s)); if (s) kinds.Shader[s] = null; }],
        glDeleteSync: ["vj", () => {}],
        glDeleteTextures: ["vij", del("Texture")],
        glDeleteVertexArrays: ["vij", del("VertexArray")],
        glDepthFunc: ["vi", f => gl.depthFunc(f)],
        glDepthMask: ["vi", m => gl.depthMask(m)],
        glDepthRangef: ["vff", (a, b) => gl.depthRange(a, b)],
        glDisable: ["vi", c => gl.disable(c)],
        glDisableVertexAttribArray: ["vi", i => gl.disableVertexAttribArray(i)],
        glDrawArrays: ["viii", (m, a, n) => gl.drawArrays(m, a, n)],
        glDrawArraysInstanced: ["viiii", (m, a, n, k) => gl.drawArraysInstanced(m, a, n, k)],
        glDrawBuffers: ["vij", (n, p) => gl.drawBuffers(Array.from({ length: n }, (_, i) => M.dv.getUint32(N(p) + i * 4, true)))],
        glDrawElements: ["viiij", (m, n, t, off) => gl.drawElements(m, n, t, N(off))],
        glDrawElementsInstanced: ["viiiji", (m, n, t, off, k) => gl.drawElementsInstanced(m, n, t, N(off), k)],
        glEnable: ["vi", c => gl.enable(c)],
        glEnableVertexAttribArray: ["vi", i => gl.enableVertexAttribArray(i)],
        glEndQuery: ["vi", t => gl.endQuery(t)],
        glFenceSync: ["jii", () => 0n],
        glFinish: ["v", () => gl.finish()],
        glFlush: ["v", () => gl.flush()],
        glFramebufferRenderbuffer: ["viiii", (t, a, rt, r) => gl.framebufferRenderbuffer(t, a, rt, get("Renderbuffer", r))],
        glFramebufferTexture2D: ["viiiii", (t, a, tt, x, l) => gl.framebufferTexture2D(t, a, tt, get("Texture", x), l)],
        glFramebufferTextureLayer: ["viiiii", (t, a, x, l, z) => gl.framebufferTextureLayer(t, a, get("Texture", x), l, z)],
        glFrontFace: ["vi", m => gl.frontFace(m)],
        glGenBuffers: ["vij", gen("Buffer")],
        glGenFramebuffers: ["vij", gen("Framebuffer")],
        glGenQueries: ["vij", gen("Query")],
        glGenRenderbuffers: ["vij", gen("Renderbuffer")],
        glGenTextures: ["vij", gen("Texture")],
        glGenVertexArrays: ["vij", gen("VertexArray")],
        glGenerateMipmap: ["vi", t => gl.generateMipmap(t)],
        glGetAttribLocation: ["iij", (p, s) => gl.getAttribLocation(get("Program", p), M.str(s))],
        glGetError: ["i", () => gl.getError()],
        glGetFloatv: ["vij", (k, p) => param(gl.getParameter(k), p, M.f32)],
        glGetIntegerv: ["vij", (k, p) => param(gl.getParameter(k), p, M.i32)],
        glGetProgramInfoLog: ["viijj", (p, cap, len, buf) => log(gl.getProgramInfoLog(get("Program", p)), cap, len, buf)],
        glGetProgramiv: ["viij", (p, k, out) => {
            const o = get("Program", p);
            M.i32(out, shaderParam(k === 0x8B84 ? 0 : gl.getProgramParameter(o, k), k, k === 0x8B84 ? gl.getProgramInfoLog(o) : ""));
        }],
        glGetQueryObjectiv: ["viij", (q, k, out) => M.i32(out, N(gl.getQueryParameter(get("Query", q), k)))],
        glGetQueryObjectui64v: ["viij", (q, k, out) => M.dv.setBigUint64(N(out), BigInt(N(gl.getQueryParameter(get("Query", q), k))), true)],
        glGetShaderInfoLog: ["viijj", (s, cap, len, buf) => log(gl.getShaderInfoLog(get("Shader", s)), cap, len, buf)],
        glGetShaderiv: ["viij", (s, k, out) => {
            const o = get("Shader", s);
            M.i32(out, shaderParam(k === 0x8B84 ? 0 : gl.getShaderParameter(o, k), k, k === 0x8B84 ? gl.getShaderInfoLog(o) : ""));
        }],
        glGetString: ["ji", k => {
            if (k === 0x1F02) return str(k, "OpenGL ES 3.0 (WebGL 2.0)");
            if (k === 0x8B8C) return str(k, "OpenGL ES GLSL ES 3.00 (WebGL)");
            if (k === 0x1F03) return str(k, exts.join(" "));
            const i = gl.getExtension("WEBGL_debug_renderer_info");
            return str(k, String(gl.getParameter(i && k === 0x1F01 ? i.UNMASKED_RENDERER_WEBGL : i && k === 0x1F00 ? i.UNMASKED_VENDOR_WEBGL : k) ?? ""));
        }],
        glGetUniformLocation: ["iij", (p, s) => {
            const o = get("Program", p), name = M.str(s);
            if (!o) return -1;
            if (!o.names.has(name)) {
                const l = gl.getUniformLocation(o, name);
                o.names.set(name, l ? o.locs.push(l) - 1 : -1);
            }
            return o.names.get(name);
        }],
        glInvalidateFramebuffer: ["viij", () => {}],
        glIsEnabled: ["ii", c => gl.isEnabled(c) ? 1 : 0],
        glLineWidth: ["vf", w => gl.lineWidth(w)],
        glLinkProgram: ["vi", p => { const o = get("Program", p); o.locs = []; o.names.clear(); gl.linkProgram(o); }],
        glPixelStorei: ["vii", (k, v) => gl.pixelStorei(k, v)],
        glPolygonOffset: ["vff", (a, b) => gl.polygonOffset(a, b)],
        glReadBuffer: ["vi", b => gl.readBuffer(b)],
        glReadPixels: ["viiiiiij", (x, y, w, h, f, t, p) => gl.readPixels(x, y, w, h, f, t, view(t, p))],
        glRenderbufferStorage: ["viiii", (t, f, w, h) => gl.renderbufferStorage(t, f, w, h)],
        glRenderbufferStorageMultisample: ["viiiii", (t, s, f, w, h) => gl.renderbufferStorageMultisample(t, s, f, w, h)],
        glScissor: ["viiii", (x, y, w, h) => gl.scissor(x, y, w, h)],
        glShaderSource: ["viijj", (s, n, ps, lens) => {
            let src = "";
            for (let i = 0; i < n; i++) {
                const p = M.dv.getBigUint64(N(ps) + i * 8, true), len = lens ? M.dv.getInt32(N(lens) + i * 4, true) : -1;
                src += len < 0 ? M.str(p) : new TextDecoder().decode(M.bytes(p, len));
            }
            gl.shaderSource(get("Shader", s), src);
        }],
        glStencilFunc: ["viii", (f, r, m) => gl.stencilFunc(f, r, m)],
        glStencilMask: ["vi", m => gl.stencilMask(m)],
        glStencilOp: ["viii", (a, b, c) => gl.stencilOp(a, b, c)],
        glTexImage2D: ["viiiiiiiij", (t, l, inf, w, h, b, f, ty, p) => gl.texImage2D(t, l, inf, w, h, b, f, ty, view(ty, p))],
        glTexImage3D: ["viiiiiiiiij", (t, l, inf, w, h, d, b, f, ty, p) => gl.texImage3D(t, l, inf, w, h, d, b, f, ty, view(ty, p))],
        glTexParameterf: ["viif", (t, k, v) => gl.texParameterf(t, k, v)],
        // ES 3.0 has no border color, the one float vector desktop GL takes here
        glTexParameterfv: ["viij", (t, k, p) => { if (k !== 0x1004) gl.texParameterf(t, k, M.dv.getFloat32(N(p), true)); }],
        glTexParameteri: ["viii", (t, k, v) => gl.texParameteri(t, k, v)],
        glTexStorage2D: ["viiiii", (t, l, f, w, h) => gl.texStorage2D(t, l, f, w, h)],
        glTexSubImage2D: ["viiiiiiiij", (t, l, x, y, w, h, f, ty, p) => gl.texSubImage2D(t, l, x, y, w, h, f, ty, view(ty, p))],
        glTexSubImage3D: ["viiiiiiiiiij", (t, l, x, y, z, w, h, d, f, ty, p) => gl.texSubImage3D(t, l, x, y, z, w, h, d, f, ty, view(ty, p))],
        glUniform1f: ["vif", (l, a) => gl.uniform1f(loc(l), a)],
        glUniform1fv: ["viij", (l, n, p) => gl.uniform1fv(loc(l), f32s(p, n))],
        glUniform1i: ["vii", (l, a) => gl.uniform1i(loc(l), a)],
        glUniform2f: ["viff", (l, a, b) => gl.uniform2f(loc(l), a, b)],
        glUniform2fv: ["viij", (l, n, p) => gl.uniform2fv(loc(l), f32s(p, n * 2))],
        glUniform2i: ["viii", (l, a, b) => gl.uniform2i(loc(l), a, b)],
        glUniform3f: ["vifff", (l, a, b, c) => gl.uniform3f(loc(l), a, b, c)],
        glUniform3fv: ["viij", (l, n, p) => gl.uniform3fv(loc(l), f32s(p, n * 3))],
        glUniform4f: ["viffff", (l, a, b, c, d) => gl.uniform4f(loc(l), a, b, c, d)],
        glUniform4fv: ["viij", (l, n, p) => gl.uniform4fv(loc(l), f32s(p, n * 4))],
        glUniformMatrix3fv: ["viiij", (l, n, t, p) => gl.uniformMatrix3fv(loc(l), !!t, f32s(p, n * 9))],
        glUniformMatrix4fv: ["viiij", (l, n, t, p) => gl.uniformMatrix4fv(loc(l), !!t, f32s(p, n * 16))],
        glUseProgram: ["vi", p => { prog = get("Program", p); gl.useProgram(prog); }],
        glVertexAttrib2f: ["viff", (i, a, b) => gl.vertexAttrib2f(i, a, b)],
        glVertexAttrib4f: ["viffff", (i, a, b, c, d) => gl.vertexAttrib4f(i, a, b, c, d)],
        glVertexAttribDivisor: ["vii", (i, d) => gl.vertexAttribDivisor(i, d)],
        glVertexAttribIPointer: ["viiiij", (i, n, t, s, off) => gl.vertexAttribIPointer(i, n, t, s, N(off))],
        glVertexAttribPointer: ["viiiiij", (i, n, t, norm, s, off) => gl.vertexAttribPointer(i, n, t, !!norm, s, N(off))],
        glViewport: ["viiii", (x, y, w, h) => gl.viewport(x, y, w, h)],
    };
}
