package com.fdezpay.tecnico;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Actualiza la app sin tienda: dice qué versión está instalada, descarga el APK
 * nuevo del sistema (con avance) y abre el instalador de Android.
 */
@CapacitorPlugin(name = "Actualizacion")
public class ActualizacionPlugin extends Plugin {
    private final ExecutorService hilo = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void infoApp(PluginCall call) {
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            JSObject r = new JSObject();
            r.put("versionCode", Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode);
            r.put("version", info.versionName);
            call.resolve(r);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    /** Descarga el APK (solo de fdezpay.com) y abre el instalador. */
    @PluginMethod
    public void instalar(PluginCall call) {
        final String url = call.getString("url", "");
        if (!url.startsWith("https://fdezpay.com/")) {
            call.reject("Dirección de descarga no permitida");
            return;
        }
        if (Build.VERSION.SDK_INT >= 26 && !getContext().getPackageManager().canRequestPackageInstalls()) {
            Intent permiso = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
            permiso.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(permiso);
            call.reject("PERMISO");
            return;
        }
        hilo.execute(() -> {
            HttpURLConnection conexion = null;
            try {
                File destino = new File(getContext().getCacheDir(), "actualizacion.apk");
                conexion = (HttpURLConnection) new URL(url).openConnection();
                conexion.setConnectTimeout(15000);
                conexion.setReadTimeout(30000);
                long total = conexion.getContentLengthLong();
                try (InputStream entrada = conexion.getInputStream(); FileOutputStream salida = new FileOutputStream(destino)) {
                    byte[] bufer = new byte[64 * 1024];
                    long leidos = 0;
                    int n;
                    int ultimo = -1;
                    while ((n = entrada.read(bufer)) > 0) {
                        salida.write(bufer, 0, n);
                        leidos += n;
                        int avance = total > 0 ? (int) (leidos * 100 / total) : -1;
                        if (avance != ultimo) {
                            ultimo = avance;
                            JSObject evento = new JSObject();
                            evento.put("avance", avance);
                            notifyListeners("avance", evento);
                        }
                    }
                }
                Uri apk = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", destino);
                Intent instalar = new Intent(Intent.ACTION_VIEW);
                instalar.setDataAndType(apk, "application/vnd.android.package-archive");
                instalar.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(instalar);
                call.resolve();
            } catch (Exception e) {
                call.reject("No se pudo descargar la actualización: " + e.getMessage());
            } finally {
                if (conexion != null) conexion.disconnect();
            }
        });
    }
}
