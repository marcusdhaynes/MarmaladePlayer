package app.marmaladeplayer.mobile;

import java.net.URI;
import java.util.HashSet;
import java.util.Set;
import java.util.Locale;

/**
 * Same-process reservation for a future prelaunch broker. Time is monotonic
 * (Android SystemClock.elapsedRealtime), not wall time. The installed player
 * currently uses only the Activity/staging methods. No session is submitted.
 */
final class PrelaunchInterlock {
    enum Entry { READY, WAIT, RECONCILE }
    enum SessionResult { LIVE, MISSING_OR_FINISHED, UNKNOWN }
    static final long MAX_WAIT_MS = 30_000;
    private final Set<Long> launches = new HashSet<>();
    private long generation, nextLease;
    private int activities;
    private int session = -1;
    private long waitSince;

    synchronized void attachExistingPlayer() {
        ++activities;
        ++generation;
    }

    synchronized void detachPlayer() {
        if (activities == 0) return;
        --activities;
        ++generation;
    }

    synchronized long reserveStaging(boolean overlayOrAsyncWork) {
        if (overlayOrAsyncWork || activities != 0 || !launches.isEmpty() || session != -1) return -1;
        return generation;
    }

    synchronized Entry mayEnter(long now) {
        if (session == -1) return Entry.READY;
        return now < waitSince || now - waitSince >= MAX_WAIT_MS ? Entry.RECONCILE : Entry.WAIT;
    }

    // Must be acquired before an explicit private MainActivity handoff; the
    // broker releases it if startActivity fails or Android kills the broker.
    synchronized long beginEntry(long now) {
        if (mayEnter(now) != Entry.READY) return -1;
        long lease = ++nextLease;
        launches.add(lease);
        ++generation;
        return lease;
    }

    synchronized boolean adoptEntry(long lease) {
        if (!launches.remove(lease)) return false;
        attachExistingPlayer();
        return true;
    }

    synchronized void cancelEntry(long lease) {
        if (launches.remove(lease)) ++generation;
    }

    synchronized boolean markSubmitted(long token, int id, long now, boolean overlayOrAsyncWork) {
        if (id < 0 || token < 0 || reserveStaging(overlayOrAsyncWork) != token) return false;
        session = id;
        waitSince = now;
        ++generation;
        return true;
    }

    synchronized void recoverSubmitted(int id, long now) {
        if (id < 0 || session != -1 || activities != 0 || !launches.isEmpty())
            throw new IllegalStateException("Persisted update must be restored before startup or staging");
        session = id;
        waitSince = now;
        ++generation;
    }

    synchronized boolean consumeResult(int id, SessionResult state) {
        if (id < 0 || session != id || state != SessionResult.MISSING_OR_FINISHED) return false;
        session = -1;
        ++generation;
        return true;
    }

    /**
     * Input from an exported launcher/deep-link Intent is untrusted. Preserve
     * only its recognized room code, never extras/flags/grants/credentials.
     * The broker can construct one explicit private intent from this value.
     */
    static String roomCode(String uri) {
        if (uri == null || uri.length() > 1024) return null;
        try {
            URI value = URI.create(uri);
            String host = value.getHost();
            if (value.getRawUserInfo() != null || value.getRawFragment() != null || host == null) return null;
            String scheme = value.getScheme();
            String path = value.getRawPath();
            String rawQuery = value.getRawQuery();
            String room = uniqueRoomQuery(rawQuery);
            if (rawQuery != null && !rawQuery.isEmpty() && room == null) return null;
            int port = value.getPort();
            if ("marmaladeplayer".equalsIgnoreCase(scheme) && "join".equalsIgnoreCase(host) && port == -1) {
                if (path != null && path.length() > 1) {
                    if (room != null || path.charAt(0) != '/') return null;
                    room = path.substring(1);
                }
            } else if ("https".equalsIgnoreCase(scheme) && (port == -1 || port == 443)) {
                if ("marmaladeum.com".equalsIgnoreCase(host)) {
                    if (!"".equals(path) && !"/".equals(path)) return null;
                } else if (!"marcusdhaynes.github.io".equalsIgnoreCase(host) ||
                        !"/MarmaladePlayer/".equals(path)) return null;
            } else return null;
            return room != null && room.matches("[A-Za-z2-9]{8}(?:[A-Za-z2-9]{4})?") ? room.toUpperCase(Locale.ROOT) : null;
        } catch (IllegalArgumentException ignored) { return null; }
    }

    // Strict deliberately: future Android intent filters must match these
    // exact room links. Unknown routes retain their original web handling.
    private static String uniqueRoomQuery(String rawQuery) {
        if (rawQuery == null || rawQuery.isEmpty()) return null;
        return rawQuery.matches("room=[A-Za-z2-9]{8}(?:[A-Za-z2-9]{4})?") ? rawQuery.substring(5) : null;
    }
}
