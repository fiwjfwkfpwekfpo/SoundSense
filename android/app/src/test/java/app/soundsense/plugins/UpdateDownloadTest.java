package app.soundsense.plugins;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

import java.io.File;
import java.net.InetAddress;
import java.nio.file.Files;
import java.util.Random;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import javax.net.ssl.HttpsURLConnection;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.SocketPolicy;
import okhttp3.tls.HandshakeCertificates;
import okhttp3.tls.HeldCertificate;
import okio.Buffer;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

/** The update download over a connection that breaks. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public final class UpdateDownloadTest {
    @Rule public final TemporaryFolder folder = new TemporaryFolder();
    private final MockWebServer server = new MockWebServer();
    private final AtomicLong reported = new AtomicLong();
    private final byte[] update = new byte[400_000];
    private File file;

    @Before public void start() throws Exception {
        HeldCertificate certificate = new HeldCertificate.Builder().addSubjectAlternativeName("localhost").build();
        server.useHttps(new HandshakeCertificates.Builder().heldCertificate(certificate).build().sslSocketFactory(), false);
        server.start(InetAddress.getByName("localhost"), 0);
        HttpsURLConnection.setDefaultSSLSocketFactory(new HandshakeCertificates.Builder().addTrustedCertificate(certificate.certificate()).build().sslSocketFactory());
        HttpsURLConnection.setDefaultHostnameVerifier((host, session) -> "localhost".equals(host));
        new Random(1).nextBytes(update); file = new File(folder.getRoot(), "update.part");
    }
    @After public void stop() throws Exception { server.shutdown(); }

    private MockResponse part(int from) { MockResponse response = new MockResponse().setBody(new Buffer().write(update, from, update.length - from)); return from == 0 ? response : response.setResponseCode(206).addHeader("Content-Range", "bytes " + from + "-" + (update.length - 1) + "/" + update.length); }
    private void download() throws Exception { UpdateInstallerPlugin.fetchPatiently(server.url("/update.apk").toString(), file, update.length, new AtomicBoolean(), new long[] { 1, 1 }, reported::set); }

    @Test public void goesOnFromTheSameByte() throws Exception {
        server.setDispatcher(new okhttp3.mockwebserver.Dispatcher() {
            private boolean broken;
            @Override public MockResponse dispatch(okhttp3.mockwebserver.RecordedRequest request) {
                if (!broken) { broken = true; return part(0).setSocketPolicy(SocketPolicy.DISCONNECT_DURING_RESPONSE_BODY); }
                String range = request.getHeader("Range"); return part(range == null ? 0 : Integer.parseInt(range.replaceAll("\\D", "")));
            }
        });
        download();
        assertArrayEquals(update, Files.readAllBytes(file.toPath())); assertEquals(update.length, reported.get());
        server.takeRequest(); String range = server.takeRequest().getHeader("Range"); assertEquals(true, range != null && !"bytes=0-".equals(range));
    }
    @Test public void followsARedirectAndWaitsForABusyServer() throws Exception {
        server.enqueue(new MockResponse().setResponseCode(503)); server.enqueue(new MockResponse().setResponseCode(302).addHeader("Location", server.url("/real.apk"))); server.enqueue(part(0));
        download(); assertArrayEquals(update, Files.readAllBytes(file.toPath()));
    }
    @Test public void startsOverWhenTheServerKnowsNoRanges() throws Exception {
        Files.write(file.toPath(), new byte[1000]); server.enqueue(part(0));
        download(); assertArrayEquals(update, Files.readAllBytes(file.toPath()));
    }
    @Test public void givesUpOnAMissingFileAndOnAnotherSize() {
        server.enqueue(new MockResponse().setResponseCode(404)); assertThrows(java.io.FileNotFoundException.class, this::download); assertEquals(1, server.getRequestCount());
        server.enqueue(new MockResponse().setBody("short")); assertThrows(SecurityException.class, this::download); assertEquals(2, server.getRequestCount());
    }
}
