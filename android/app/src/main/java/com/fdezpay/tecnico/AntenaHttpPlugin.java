package com.fdezpay.tecnico;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.cert.X509Certificate;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

import android.content.Context;
import android.os.PowerManager;

/**
 * HTTP hacia las antenas Ubiquiti de la red local. airOS obliga a HTTPS con
 * un certificado autofirmado que Android rechaza; aquí se acepta, pero SOLO
 * para IPs privadas (192.168.x, 10.x, 172.16-31.x, 169.254.x). Nada de esto
 * toca la conexión con el sistema, que sigue validando su certificado.
 * No sigue redirecciones y no guarda cookies: eso lo maneja la página.
 */
@CapacitorPlugin(name = "AntenaHttp")
public class AntenaHttpPlugin extends Plugin {

    private final ExecutorService hilos = Executors.newCachedThreadPool();
    private static SSLSocketFactory confiarEnTodo;

    private static synchronized SSLSocketFactory fabricaSinValidar() throws Exception {
        if (confiarEnTodo == null) {
            TrustManager[] confianza = new TrustManager[] {
                new X509TrustManager() {
                    public void checkClientTrusted(X509Certificate[] c, String t) {}
                    public void checkServerTrusted(X509Certificate[] c, String t) {}
                    public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
                }
            };
            SSLContext contexto = SSLContext.getInstance("TLS");
            contexto.init(null, confianza, new java.security.SecureRandom());
            confiarEnTodo = contexto.getSocketFactory();
        }
        return confiarEnTodo;
    }

    /** Solo IPs escritas como número y privadas: nunca un nombre de dominio. */
    static boolean esIpLocal(String host) {
        if (host == null || !host.matches("^\\d{1,3}(\\.\\d{1,3}){3}$")) return false;
        try {
            InetAddress ip = InetAddress.getByName(host);
            return ip.isSiteLocalAddress() || ip.isLinkLocalAddress();
        } catch (Exception e) {
            return false;
        }
    }

    @PluginMethod
    public void request(PluginCall call) {
        hilos.execute(() -> {
            HttpURLConnection conexion = null;
            try {
                URL url = new URL(call.getString("url", ""));
                if (!esIpLocal(url.getHost())) {
                    call.reject("Solo se permiten IPs de la red local");
                    return;
                }
                conexion = (HttpURLConnection) url.openConnection();
                if (conexion instanceof HttpsURLConnection) {
                    HttpsURLConnection segura = (HttpsURLConnection) conexion;
                    segura.setSSLSocketFactory(fabricaSinValidar());
                    segura.setHostnameVerifier((nombre, sesion) -> true);
                }
                int espera = call.getInt("timeoutMs", 8000);
                conexion.setConnectTimeout(espera);
                conexion.setReadTimeout(espera * 2);
                conexion.setInstanceFollowRedirects(false);
                conexion.setUseCaches(false);
                String metodo = call.getString("method", "GET");
                conexion.setRequestMethod(metodo);

                JSObject cabeceras = call.getObject("headers", new JSObject());
                Iterator<String> llaves = cabeceras.keys();
                while (llaves.hasNext()) {
                    String llave = llaves.next();
                    conexion.setRequestProperty(llave, cabeceras.getString(llave));
                }

                JSArray campos = call.getArray("campos", null);
                JSObject formulario = call.getObject("formulario", null);
                if (campos != null) {
                    escribirMultipart(conexion, campos);
                } else if (formulario != null) {
                    escribirFormulario(conexion, formulario);
                }

                int estado = conexion.getResponseCode();
                JSObject respuestaCabeceras = new JSObject();
                for (Map.Entry<String, List<String>> e : conexion.getHeaderFields().entrySet()) {
                    if (e.getKey() == null) continue;
                    respuestaCabeceras.put(e.getKey(), String.join(", ", e.getValue()));
                }
                InputStream entrada = estado >= 400 ? conexion.getErrorStream() : conexion.getInputStream();
                String cuerpo = "";
                if (entrada != null) {
                    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                    byte[] bufer = new byte[8192];
                    int leidos;
                    while ((leidos = entrada.read(bufer)) != -1) bytes.write(bufer, 0, leidos);
                    cuerpo = bytes.toString("UTF-8");
                }
                JSObject resultado = new JSObject();
                resultado.put("status", estado);
                resultado.put("headers", respuestaCabeceras);
                resultado.put("data", cuerpo);
                call.resolve(resultado);
            } catch (Exception e) {
                call.reject(e.getClass().getSimpleName() + ": " + e.getMessage());
            } finally {
                if (conexion != null) conexion.disconnect();
            }
        });
    }

    // ------------------------------------------------------------ descubrimiento
    // Descubrimiento de Ubiquiti (UDP 10001, como "Discovery" de airOS y la app de
    // Ubiquiti): la antena contesta con su IP, MAC y modelo tenga la IP que tenga
    // (DHCP del módem, 192.168.1.20 de fábrica o la de su LAN en modo router).
    @PluginMethod
    public void descubrir(PluginCall call) {
        final int espera = call.getInt("esperaMs", 2500);
        hilos.execute(() -> {
            android.net.wifi.WifiManager.MulticastLock candado = null;
            java.net.DatagramSocket socket = null;
            JSArray encontrados = new JSArray();
            java.util.Set<String> vistos = new java.util.HashSet<>();
            try {
                android.net.wifi.WifiManager wifi = (android.net.wifi.WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wifi != null) {
                    candado = wifi.createMulticastLock("FdezNet:descubrir");
                    candado.setReferenceCounted(false);
                    candado.acquire();
                }
                socket = new java.net.DatagramSocket();
                socket.setBroadcast(true);
                socket.setSoTimeout(400);
                byte[] pregunta = new byte[] {0x01, 0x00, 0x00, 0x00};
                java.util.List<InetAddress> destinos = new java.util.ArrayList<>();
                destinos.add(InetAddress.getByName("255.255.255.255"));
                // Direcciones conocidas, de una en una: el broadcast no cruza el módem del
                // cliente y la antena instalada (modo router) queda del lado de su WAN.
                JSArray directas = call.getArray("ips");
                if (directas != null) {
                    for (int k = 0; k < directas.length(); k++) {
                        try { destinos.add(InetAddress.getByName(directas.getString(k))); } catch (Exception ignorado) { }
                    }
                }
                for (java.net.NetworkInterface red : java.util.Collections.list(java.net.NetworkInterface.getNetworkInterfaces())) {
                    for (java.net.InterfaceAddress dir : red.getInterfaceAddresses()) {
                        if (dir.getBroadcast() != null) destinos.add(dir.getBroadcast());
                    }
                }
                long fin = System.currentTimeMillis() + espera;
                long siguienteEnvio = 0;
                byte[] bufer = new byte[1500];
                while (System.currentTimeMillis() < fin) {
                    if (System.currentTimeMillis() >= siguienteEnvio) {
                        for (InetAddress destino : destinos) {
                            try { socket.send(new java.net.DatagramPacket(pregunta, pregunta.length, destino, 10001)); } catch (Exception ignorado) { }
                        }
                        siguienteEnvio = System.currentTimeMillis() + 800;
                    }
                    java.net.DatagramPacket respuesta = new java.net.DatagramPacket(bufer, bufer.length);
                    try {
                        socket.receive(respuesta);
                    } catch (java.net.SocketTimeoutException t) {
                        continue;
                    }
                    JSObject equipo = leerDescubrimiento(respuesta.getData(), respuesta.getLength(), respuesta.getAddress().getHostAddress());
                    if (equipo != null && vistos.add(equipo.getString("mac", "") + equipo.getString("ip", ""))) encontrados.put(equipo);
                }
                JSObject resultado = new JSObject();
                resultado.put("equipos", encontrados);
                call.resolve(resultado);
            } catch (Exception e) {
                call.reject(e.getClass().getSimpleName() + ": " + e.getMessage());
            } finally {
                if (socket != null) socket.close();
                if (candado != null && candado.isHeld()) candado.release();
            }
        });
    }

    // Saltos de red hacia afuera (ping con TTL 1, 2, 3): el router que contesta en
    // cada salto. Detrás del módem del cliente, el segundo salto es la antena en
    // modo router, tenga la IP que tenga. No necesita internet: basta la ruta.
    @PluginMethod
    public void saltos(PluginCall call) {
        hilos.execute(() -> {
            JSArray ips = new JSArray();
            java.util.regex.Pattern desde = java.util.regex.Pattern.compile("[Ff]rom (\\d+\\.\\d+\\.\\d+\\.\\d+)");
            for (int ttl = 1; ttl <= 3; ttl++) {
                try {
                    Process proceso = new ProcessBuilder("/system/bin/ping", "-c", "1", "-W", "1", "-t", String.valueOf(ttl), "8.8.8.8")
                        .redirectErrorStream(true).start();
                    String salida = new String(leerTodo(proceso.getInputStream()), StandardCharsets.UTF_8);
                    proceso.waitFor();
                    java.util.regex.Matcher m = desde.matcher(salida);
                    ips.put(m.find() ? m.group(1) : "");
                } catch (Exception e) {
                    ips.put("");
                }
            }
            JSObject resultado = new JSObject();
            resultado.put("ips", ips);
            call.resolve(resultado);
        });
    }

    private static byte[] leerTodo(java.io.InputStream entrada) throws java.io.IOException {
        java.io.ByteArrayOutputStream salida = new java.io.ByteArrayOutputStream();
        byte[] bufer = new byte[1024];
        int n;
        while ((n = entrada.read(bufer)) > 0) salida.write(bufer, 0, n);
        return salida.toByteArray();
    }

    /** Respuesta v1 de Ubiquiti: 0x01 0x00 largo(2) y campos tipo(1) largo(2) valor. */
    private static JSObject leerDescubrimiento(byte[] datos, int largo, String origen) {
        if (largo < 4 || datos[0] != 0x01 || datos[1] != 0x00) return null;
        JSObject equipo = new JSObject();
        equipo.put("ip", origen);
        String ipPreferida = null;
        int i = 4;
        while (i + 3 <= largo) {
            int tipo = datos[i] & 0xff;
            int n = ((datos[i + 1] & 0xff) << 8) | (datos[i + 2] & 0xff);
            int ini = i + 3;
            if (ini + n > largo) break;
            if ((tipo == 0x01 || tipo == 0x02) && n >= 6) {
                equipo.put("mac", String.format("%02X:%02X:%02X:%02X:%02X:%02X", datos[ini] & 0xff, datos[ini + 1] & 0xff,
                    datos[ini + 2] & 0xff, datos[ini + 3] & 0xff, datos[ini + 4] & 0xff, datos[ini + 5] & 0xff));
                if (tipo == 0x02 && n >= 10) {
                    String ip = (datos[ini + 6] & 0xff) + "." + (datos[ini + 7] & 0xff) + "." + (datos[ini + 8] & 0xff) + "." + (datos[ini + 9] & 0xff);
                    // Se prefiere una IP real a la 169.254 (auto IP).
                    if (!ip.startsWith("169.254.") && (ipPreferida == null || ip.equals(origen))) ipPreferida = ip;
                }
            } else if (tipo == 0x03) {
                equipo.put("firmware", new String(datos, ini, n, StandardCharsets.UTF_8));
            } else if (tipo == 0x0B) {
                equipo.put("nombre", new String(datos, ini, n, StandardCharsets.UTF_8));
            } else if (tipo == 0x0C || tipo == 0x14) {
                equipo.put("modelo", new String(datos, ini, n, StandardCharsets.UTF_8));
            } else if (tipo == 0x0D) {
                equipo.put("ssid", new String(datos, ini, n, StandardCharsets.UTF_8));
            }
            i = ini + n;
        }
        if (ipPreferida != null && !origen.equals(ipPreferida) && origen.startsWith("169.254.")) equipo.put("ip", ipPreferida);
        return equipo.has("mac") ? equipo : null;
    }

    // ------------------------------------------------------------ pitido
    // Para alinear con las dos manos: lee la señal de la antena y pita más
    // rápido y más agudo mientras mejor sea. Corre aquí (no en la página) para
    // que siga con el celular bloqueado; mantiene la CPU despierta mientras pita.
    private final java.util.concurrent.atomic.AtomicInteger sesionPitido = new java.util.concurrent.atomic.AtomicInteger();
    private volatile int senalActual = 0;
    private volatile boolean enlazadaActual = false;
    private PowerManager.WakeLock despierto;
    private static final long MAXIMO_PITIDO_MS = 30 * 60 * 1000L;

    @PluginMethod
    public void iniciarPitido(PluginCall call) {
        final String url = call.getString("url", "");
        final String cookie = call.getString("cookie", "");
        try {
            if (!esIpLocal(new URL(url).getHost())) {
                call.reject("Solo se permiten IPs de la red local");
                return;
            }
        } catch (Exception e) {
            call.reject("URL inválida");
            return;
        }
        detener();
        PowerManager energia = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        despierto = energia.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "FdezNet:alinear");
        despierto.acquire(MAXIMO_PITIDO_MS);
        final long inicio = System.currentTimeMillis();
        final int sesion = sesionPitido.incrementAndGet();
        Thread lector = new Thread(() -> {
            while (sesionPitido.get() == sesion && System.currentTimeMillis() - inicio < MAXIMO_PITIDO_MS) {
                leerSenal(url, cookie);
                dormir(500);
            }
        });
        Thread pitador = new Thread(() -> {
            while (sesionPitido.get() == sesion && System.currentTimeMillis() - inicio < MAXIMO_PITIDO_MS) {
                if (!enlazadaActual) {
                    // Sin enlace: tono grave y largo, despacio.
                    tono(220, 400);
                    dormir(2200);
                    continue;
                }
                // Por nivel, con la tabla de señal del dueño (cada nivel suena distinto):
                // excelente (-60 o mejor) agudo y rápido, más rápido mientras mejor;
                // óptima (-60 a -65) medio; aceptable (-65 a -70) lento; débil grave y muy lento.
                int s = senalActual;
                int hz;
                long pausa;
                if (s >= -60) {
                    double f = Math.max(0, Math.min(1, (s + 60) / 15.0));   // -60 → 0, -45 → 1
                    hz = (int) (1700 + f * 500);
                    pausa = (long) (220 - f * 160);
                } else if (s >= -65) {
                    hz = 1250;
                    pausa = 420;
                } else if (s >= -70) {
                    hz = 850;
                    pausa = 750;
                } else {
                    hz = 450;
                    pausa = 1300;
                }
                tono(hz, 70);
                dormir(70 + pausa);
            }
        });
        lector.start();
        pitador.start();
        call.resolve();
    }

    @PluginMethod
    public void detenerPitido(PluginCall call) {
        detener();
        call.resolve();
    }

    private void detener() {
        sesionPitido.incrementAndGet();
        if (despierto != null && despierto.isHeld()) despierto.release();
        despierto = null;
    }

    @Override
    protected void handleOnDestroy() {
        detener();
        super.handleOnDestroy();
    }

    private void leerSenal(String url, String cookie) {
        HttpURLConnection conexion = null;
        try {
            conexion = (HttpURLConnection) new URL(url).openConnection();
            if (conexion instanceof HttpsURLConnection) {
                ((HttpsURLConnection) conexion).setSSLSocketFactory(fabricaSinValidar());
                ((HttpsURLConnection) conexion).setHostnameVerifier((n, x) -> true);
            }
            conexion.setConnectTimeout(3000);
            conexion.setReadTimeout(3000);
            conexion.setInstanceFollowRedirects(false);
            if (cookie != null && !cookie.isEmpty()) conexion.setRequestProperty("Cookie", cookie);
            if (conexion.getResponseCode() != 200) return;
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            InputStream entrada = conexion.getInputStream();
            byte[] bufer = new byte[8192];
            int leidos;
            while ((leidos = entrada.read(bufer)) != -1) bytes.write(bufer, 0, leidos);
            JSONObject wifi = new JSONObject(bytes.toString("UTF-8")).optJSONObject("wireless");
            if (wifi == null) return;
            String ap = wifi.optString("apmac", "");
            enlazadaActual = !ap.isEmpty() && !"00:00:00:00:00:00".equals(ap);
            senalActual = wifi.optInt("signal", 0);
        } catch (Exception e) {
            enlazadaActual = false;
        } finally {
            if (conexion != null) conexion.disconnect();
        }
    }

    /** Un pitido senoidal de la frecuencia exacta (ToneGenerator solo tiene tonos fijos). */
    private static void tono(int hz, int ms) {
        int muestras = 44100 * ms / 1000;
        short[] buffer = new short[muestras];
        for (int i = 0; i < muestras; i++) {
            double envolvente = Math.min(1.0, Math.min(i, muestras - i) / 300.0);   // sin chasquidos
            buffer[i] = (short) (Math.sin(2 * Math.PI * hz * i / 44100.0) * 30000 * envolvente);
        }
        android.media.AudioTrack pista = null;
        try {
            pista = new android.media.AudioTrack.Builder()
                .setAudioAttributes(new android.media.AudioAttributes.Builder()
                    .setUsage(android.media.AudioAttributes.USAGE_ALARM)
                    .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                .setAudioFormat(new android.media.AudioFormat.Builder()
                    .setEncoding(android.media.AudioFormat.ENCODING_PCM_16BIT).setSampleRate(44100)
                    .setChannelMask(android.media.AudioFormat.CHANNEL_OUT_MONO).build())
                .setBufferSizeInBytes(muestras * 2)
                .setTransferMode(android.media.AudioTrack.MODE_STATIC)
                .build();
            pista.write(buffer, 0, muestras);
            pista.play();
            dormir(ms);
        } catch (Exception ignorado) {
            // Sin audio disponible: se sigue intentando en el siguiente pitido.
        } finally {
            if (pista != null) pista.release();
        }
    }

    private static void dormir(long ms) {
        try { Thread.sleep(ms); } catch (InterruptedException ignorado) { Thread.currentThread().interrupt(); }
    }

    private static void escribirFormulario(HttpURLConnection conexion, JSObject datos) throws Exception {
        StringBuilder cuerpo = new StringBuilder();
        Iterator<String> llaves = datos.keys();
        while (llaves.hasNext()) {
            String llave = llaves.next();
            if (cuerpo.length() > 0) cuerpo.append('&');
            cuerpo.append(URLEncoder.encode(llave, "UTF-8")).append('=')
                  .append(URLEncoder.encode(datos.getString(llave), "UTF-8"));
        }
        conexion.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
        enviar(conexion, cuerpo.toString().getBytes(StandardCharsets.UTF_8));
    }

    /** El lighttpd de airOS no entiende cuerpos "chunked": va completo y con su tamaño. */
    private static void enviar(HttpURLConnection conexion, byte[] cuerpo) throws Exception {
        conexion.setDoOutput(true);
        conexion.setFixedLengthStreamingMode(cuerpo.length);
        try (java.io.OutputStream salida = conexion.getOutputStream()) {
            salida.write(cuerpo);
        }
    }

    /** campos: [{key, value, type: "string"}] o [{key, value(base64), type: "base64File", fileName, contentType}]. */
    private static void escribirMultipart(HttpURLConnection conexion, JSArray campos) throws Exception {
        String limite = "----FdezPay" + UUID.randomUUID().toString().replace("-", "");
        conexion.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + limite);
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (DataOutputStream salida = new DataOutputStream(bytes)) {
            for (int i = 0; i < campos.length(); i++) {
                JSONObject campo = campos.getJSONObject(i);
                String tipo = campo.optString("type", "string");
                salida.writeBytes("--" + limite + "\r\n");
                if ("base64File".equals(tipo)) {
                    salida.writeBytes("Content-Disposition: form-data; name=\"" + campo.getString("key")
                        + "\"; filename=\"" + campo.optString("fileName", "archivo") + "\"\r\n");
                    salida.writeBytes("Content-Type: " + campo.optString("contentType", "application/octet-stream") + "\r\n\r\n");
                    salida.write(android.util.Base64.decode(campo.getString("value"), android.util.Base64.DEFAULT));
                } else {
                    salida.writeBytes("Content-Disposition: form-data; name=\"" + campo.getString("key") + "\"\r\n\r\n");
                    salida.write(campo.optString("value", "").getBytes(StandardCharsets.UTF_8));
                }
                salida.writeBytes("\r\n");
            }
            salida.writeBytes("--" + limite + "--\r\n");
        }
        enviar(conexion, bytes.toByteArray());
    }
}
