package app.soundsense.playback;

import app.soundsense.debug.PlaybackDiagnostics;
import android.media.MediaPlayer;
import android.media.audiofx.AudioEffect;
import android.media.audiofx.DynamicsProcessing;
import android.media.audiofx.EnvironmentalReverb;
import android.media.audiofx.Equalizer;
import android.os.Build;
import androidx.media3.common.AuxEffectInfo;
import androidx.media3.exoplayer.ExoPlayer;
import org.json.JSONArray;
import org.json.JSONObject;

/** Optional session effects. A platform effect that is unavailable must never interrupt decoding. */
final class PlaybackEffects {
    private static final int[] FREQUENCIES = {32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000};
    private AudioEffect equalizer;
    private EnvironmentalReverb reverb;
    private int session;

    void apply(int id, JSONObject options, MediaPlayer player, ExoPlayer stream, String track) {
        if (id <= 0) return;
        if (session != id) { release(); session = id; }
        JSONArray levels = options == null ? null : options.optJSONArray("bands");
        boolean enabled = false;
        for (int i = 0; levels != null && i < FREQUENCIES.length; i++) enabled |= Math.abs(levels.optDouble(i, 0)) > .01;
        if (!enabled) {
            if (equalizer != null) { equalizer.release(); equalizer = null; }
        } else {
            try {
                if (equalizer == null && Build.VERSION.SDK_INT >= 28) {
                    try { equalizer = Api28.create(id); } catch (RuntimeException ignored) { /* Legacy hardware can still have a session EQ. */ }
                }
                if (equalizer == null) equalizer = new Equalizer(0, id);
                if (equalizer instanceof Equalizer) applyLegacy((Equalizer)equalizer, levels);
                else if (Build.VERSION.SDK_INT >= 28) Api28.set(equalizer, levels);
                equalizer.setEnabled(true);
            } catch (RuntimeException error) { PlaybackDiagnostics.record("audio.eq.unsupported", track, error.getClass().getSimpleName(), "unsupported", null); }
        }
        float mix = options == null ? 0 : (float)Math.max(0, Math.min(1, options.optDouble("mix", 0)));
        try {
            if (mix > 0) {
                if (reverb == null) reverb = new EnvironmentalReverb(0, 0);
                float room = (float)Math.max(0, Math.min(1, options.optDouble("room", .45)));
                reverb.setRoomLevel((short)0); reverb.setDecayTime(300 + Math.round(3000 * room));
                reverb.setReverbLevel((short)-300); reverb.setEnabled(true);
                if (stream != null) stream.setAuxEffectInfo(new AuxEffectInfo(reverb.getId(), mix));
                else if (player != null) { player.attachAuxEffect(reverb.getId()); player.setAuxEffectSendLevel(mix); }
            } else if (reverb != null) {
                if (stream != null) stream.clearAuxEffectInfo();
                else if (player != null) player.attachAuxEffect(0);
                reverb.release(); reverb = null;
            }
        } catch (RuntimeException error) { PlaybackDiagnostics.record("audio.reverb.unsupported", track, error.getClass().getSimpleName(), "unsupported", null); }
    }

    private static final class Api28 {
        static AudioEffect create(int id) {
            DynamicsProcessing.Config config = new DynamicsProcessing.Config.Builder(
                DynamicsProcessing.VARIANT_FAVOR_FREQUENCY_RESOLUTION, 2, true, FREQUENCIES.length, false, 0, false, 0, false
            ).build();
            return new DynamicsProcessing(0, id, config);
        }
        static void set(AudioEffect effect, JSONArray levels) {
            DynamicsProcessing eq = (DynamicsProcessing)effect;
            for (int i = 0; i < FREQUENCIES.length; i++) {
                float gain = (float)Math.max(-12, Math.min(12, levels.optDouble(i, 0)));
                eq.setPreEqBandAllChannelsTo(i, new DynamicsProcessing.EqBand(true, FREQUENCIES[i], gain));
            }
        }
    }

    /** Project the ten requested bands onto the device's available center frequencies on older hardware. */
    private static void applyLegacy(Equalizer eq, JSONArray levels) {
        short[] range = eq.getBandLevelRange();
        for (short band = 0; band < eq.getNumberOfBands(); band++) {
            double hz = eq.getCenterFreq(band) / 1000.0, sum = 0, weights = 0;
            for (int i = 0; i < FREQUENCIES.length; i++) {
                double distance = Math.log(hz / FREQUENCIES[i]) / Math.log(2);
                double weight = Math.exp(-distance * distance);
                sum += levels.optDouble(i, 0) * weight; weights += weight;
            }
            eq.setBandLevel(band, (short)Math.max(range[0], Math.min(range[1], Math.round(100 * sum / Math.max(.001, weights)))));
        }
    }

    void release() {
        if (equalizer != null) { equalizer.release(); equalizer = null; }
        if (reverb != null) { reverb.release(); reverb = null; }
        session = 0;
    }
}
