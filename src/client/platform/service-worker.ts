/** Whether this page comes from a server on this computer over plain http, as the BirriaSDR bridge serves it. */
export function servedLocally({ protocol, hostname }: Pick<Location, 'protocol' | 'hostname'> = location): boolean {
	return !import.meta.env.DEV && protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(hostname);
}

/**
 * The public page works offline through its service worker. A page from the bridge doesn't need that: the cache would
 * only show the old page after an update, so an earlier service worker and its cache are removed.
 */
export async function setUpServiceWorker(): Promise<void> {
	if (import.meta.env.DEV || !('serviceWorker' in navigator)) return;
	if (!servedLocally()) {
		// When a new service worker takes control (after update), reload to get fresh assets
		navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload());
		if (document.readyState !== 'complete') await new Promise((resolve) => window.addEventListener('load', resolve, { once: true }));
		await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL });
		return;
	}
	for (const registration of await navigator.serviceWorker.getRegistrations()) await registration.unregister();
	for (const name of await caches.keys()) if (name.startsWith('workbox-') || name === 'api-cache') await caches.delete(name);
}
