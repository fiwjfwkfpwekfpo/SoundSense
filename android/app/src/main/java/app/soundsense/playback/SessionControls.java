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
}
