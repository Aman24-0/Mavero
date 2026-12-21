/**
 * Wrangler imports a .wasm asset as an ALREADY-COMPILED WebAssembly.Module
 * when the [[rules]] type is "CompiledWasm" (see wrangler.toml). This
 * declaration keeps editors and any ad-hoc tsc run happy.
 */
declare module '*.wasm' {
	const module_: WebAssembly.Module;
	export default module_;
}
