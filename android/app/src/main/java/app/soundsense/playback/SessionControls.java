package app.soundsense.playback;

final class SessionControls {
    private String lastDirection = "";
    private long lastPress;
    boolean accepts(String direction, long time) {
        if (direction.equals(lastDirection) && time - lastPress < 220) return false;
        lastDirection = direction; lastPress = time; return true;
    }
    static boolean restart(double seconds, boolean hasPrevious) { return !hasPrevious || seconds > 5; }
    static String pending(boolean liked) { return (liked ? "1:" : "0:") + java.util.UUID.randomUUID(); }
    static boolean liked(String pending, boolean fallback) { return pending == null ? fallback : pending.startsWith("1:"); }
    static boolean acknowledged(String current, String received) { return current != null && current.equals(received); }

    /*
     * The system extrapolates the position of a media session from its last state, so an unchanged state
     * repeated every second only wakes the system process and everything that listens to the session.
     */
    private static final long DRIFT_MS = 400;
    private String stateKey = "";
    private long statePosition, stateAt;
    private float stateSpeed;
    /** True when the state has to be sent; it is then remembered as the one the system has. */
    boolean stateChanged(String key, long position, float speed, long now) {
        if (key.equals(stateKey) && speed == stateSpeed && Math.abs(statePosition + (long)((now - stateAt) * stateSpeed) - position) < DRIFT_MS) return false;
        stateKey = key; statePosition = position; stateSpeed = speed; stateAt = now;
        return true;
    }
}
