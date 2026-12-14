/**
 * A piece of the page that is fetched once. A fetch that failed is forgotten, so the next ask tries again. One that
 * arrived is kept for the life of the page: every later ask is answered from it, with no request.
 */
export function fetchOnce<T>(fetch: () => Promise<T>): () => Promise<T> {
    let held: Promise<T> | undefined;
    return () => {
        if (held === undefined) {
            const asked = fetch();
            held = asked;
            asked.catch(() => {
                if (held === asked) held = undefined;
            });
        }
        return held;
    };
}
