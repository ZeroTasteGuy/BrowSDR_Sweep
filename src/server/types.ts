export interface Env {
	DATABASES: R2Bucket;
	ASSETS: {
		fetch(request: Request): Promise<Response>;
	};
}
