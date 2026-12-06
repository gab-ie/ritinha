const MINUTE = 60_000;
const accountPolicy = { attempts: 5, windowMs: 15 * MINUTE, restrictionMs: MINUTE };
const originPolicy = { attempts: 60, windowMs: 5 * MINUTE, restrictionMs: 30_000 };
const maxConcurrent = 4;
const maxEntries = 4096;

function createLoginLimits(clock) {
    const accounts = new Map();
    const origins = new Map();
    let concurrent = 0;

    function getBucket(buckets, key, policy) {
        const now = clock();
        for (const [id, bucket] of buckets) {
            if (!bucket.pending && now >= (bucket.blockedUntil || bucket.until)) buckets.delete(id);
        }
        const existing = buckets.get(key);
        if (existing) return existing;
        if (buckets.size >= maxEntries) return undefined;
        const bucket = { failures: 0, pending: 0, until: now + policy.windowMs, blockedUntil: 0 };
        buckets.set(key, bucket);
        return bucket;
    }

    function reserve(bucket, policy) {
        if (!bucket) return { retryAfter: 30 };
        const now = clock();
        if (bucket.blockedUntil > now) return { retryAfter: Math.ceil((bucket.blockedUntil - now) / 1000) };
        if (bucket.failures + bucket.pending >= policy.attempts) return { retryAfter: 1 };
        bucket.pending++;
        return {
            finish(outcome, resetOnSuccess = false) {
                bucket.pending--;
                if (outcome === 'success' && resetOnSuccess) {
                    bucket.failures = 0;
                    bucket.until = clock() + policy.windowMs;
                    bucket.blockedUntil = 0;
                } else if (outcome === 'failure') {
                    const finishedAt = clock();
                    if (finishedAt >= bucket.until) {
                        bucket.failures = 0;
                        bucket.until = finishedAt + policy.windowMs;
                    }
                    if (++bucket.failures === policy.attempts) {
                        bucket.blockedUntil = finishedAt + policy.restrictionMs;
                    }
                }
            }
        };
    }

    function fromOrigin(origin) {
        if (concurrent >= maxConcurrent) return { retryAfter: 1 };
        const reservation = reserve(getBucket(origins, origin, originPolicy), originPolicy);
        if (!reservation.finish) return reservation;
        concurrent++;
        return {
            finish(outcome) {
                reservation.finish(outcome);
                concurrent--;
            }
        };
    }

    function forAccount(account) {
        return reserve(getBucket(accounts, account, accountPolicy), accountPolicy);
    }

    return { fromOrigin, forAccount };
}

module.exports = { createLoginLimits };
