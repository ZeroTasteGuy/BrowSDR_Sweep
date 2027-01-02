import type { Env } from './types';
import { updateMaritimeDatabase } from './maritime-db/update';
import { updateDatabase } from './aircraft-db/update';
/**
 * BrowSDR - Cloudflare Worker
 *
 * Serves the static BrowSDR frontend from dist/ and refreshes aircraft and maritime metadata weekly.
 * All static assets (HTML, JS, CSS, WASM) are served via the ASSETS binding.
 *
 * - Run `npm run dev:worker` to start the Worker on http://localhost:8788/
 * - Run `npm run deploy` to publish to Cloudflare
 */

export default {
	async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
		const results = await Promise.allSettled([updateDatabase(env.DATABASES), updateMaritimeDatabase(env.DATABASES)]);
		const failures = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
		if (failures.length)
			throw new AggregateError(
				failures.map((result) => String(result.reason)),
				'Database refresh failed',
			);
	},
	async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
		const url = new URL(request.url);

		// Proxy HuggingFace model downloads to avoid CORS issues
		if (url.pathname.startsWith('/hf-proxy/')) {
			const hfPath = url.pathname.slice('/hf-proxy/'.length) + url.search;
			const hfUrl = `https://huggingface.co/${hfPath}`;

			const hfResponse = await fetch(hfUrl, {
				method: request.method,
				headers: {
					'User-Agent': 'BrowSDR-Worker',
				},
			});

			const response = new Response(hfResponse.body, {
				status: hfResponse.status,
				headers: hfResponse.headers,
			});
			response.headers.set('Access-Control-Allow-Origin', '*');
			response.headers.delete('Set-Cookie');
			return response;
		}

		// Serve static assets with cross-origin isolation headers
		const response = await env.ASSETS.fetch(request);
		const newResponse = new Response(response.body, response);
		newResponse.headers.set('Cross-Origin-Opener-Policy', 'same-origin');
		newResponse.headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
		return newResponse;
	},
};
