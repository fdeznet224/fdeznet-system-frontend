import { useEffect, useState } from 'react';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { ArrowDownTrayIcon, XMarkIcon } from '@heroicons/react/24/outline';

/** App de Android del técnico: aviso y descarga del APK nuevo (sin tienda). */
const Actualizacion = registerPlugin<{
    infoApp(): Promise<{ versionCode: number; version: string }>;
    instalar(opciones: { url: string }): Promise<void>;
    addListener(evento: 'avance', fn: (e: { avance: number }) => void): Promise<PluginListenerHandle>;
}>('Actualizacion');

interface Publicada {
    version_code: number;
    version: string | null;
    notas: string | null;
    url: string | null;
}

const ORIGEN = 'https://fdezpay.com';
const POSPUESTA = 'app-actualizacion-pospuesta';

export default function ActualizacionApp() {
    const [nueva, setNueva] = useState<Publicada | null>(null);
    const [sinPlugin, setSinPlugin] = useState(false);
    const [avance, setAvance] = useState<number | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!Capacitor.isNativePlatform()) return;
        let vivo = true;
        (async () => {
            try {
                const publicada: Publicada = await fetch(`/api/public/app-tecnico`, { cache: 'no-store' }).then((r) => r.json());
                if (!publicada.url || !publicada.version_code) return;
                if (sessionStorage.getItem(POSPUESTA) === String(publicada.version_code)) return;
                let instalada = 0;
                try {
                    instalada = (await Actualizacion.infoApp()).versionCode;
                } catch {
                    // App anterior sin el componente de actualización: se instala una vez a mano.
                    if (vivo) setSinPlugin(true);
                }
                if (vivo && publicada.version_code > instalada) setNueva(publicada);
            } catch {
                /* sin internet: se revisa la próxima vez */
            }
        })();
        return () => { vivo = false; };
    }, []);

    if (!nueva) return null;

    const actualizar = async () => {
        setError(null);
        setAvance(0);
        const escucha = await Actualizacion.addListener('avance', (e) => setAvance(e.avance));
        try {
            await Actualizacion.instalar({ url: `${ORIGEN}${nueva.url}` });
            setAvance(100);
        } catch (e) {
            const texto = e instanceof Error ? e.message : String(e);
            setAvance(null);
            setError(texto.includes('PERMISO')
                ? 'Activa "Permitir de esta fuente" para FdezNet Técnico y vuelve a tocar Actualizar.'
                : 'No se pudo descargar. Revisa el internet y vuelve a intentar.');
        } finally {
            void escucha.remove();
        }
    };

    const posponer = () => {
        sessionStorage.setItem(POSPUESTA, String(nueva.version_code));
        setNueva(null);
    };

    return (
        <div className="fixed inset-x-0 bottom-0 z-[60] p-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
            <div className="mx-auto max-w-md rounded-2xl bg-slate-900 p-4 text-white shadow-2xl ring-1 ring-white/10">
                <div className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600">
                        <ArrowDownTrayIcon className="h-5 w-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                        <p className="font-bold">Nueva versión de la app{nueva.version ? ` (${nueva.version})` : ''}</p>
                        <p className="text-xs text-slate-300">{nueva.notas || 'Mejoras y correcciones.'}</p>
                    </div>
                    {avance === null && (
                        <button type="button" onClick={posponer} className="p-1 text-slate-400" aria-label="Después"><XMarkIcon className="h-5 w-5" /></button>
                    )}
                </div>
                {sinPlugin ? (
                    <p className="mt-3 rounded-xl bg-white/10 p-3 text-xs">
                        Esta versión de la app no se actualiza sola. Descarga e instala la nueva una vez desde
                        <b className="block break-all font-mono">fdezpay.com/api/public/app-tecnico/descargar</b>
                        y desde ahí se actualizará desde aquí.
                    </p>
                ) : avance !== null ? (
                    <div className="mt-3">
                        <div className="h-2 overflow-hidden rounded-full bg-white/10">
                            <div className="h-full rounded-full bg-blue-500 transition-all" style={{ width: `${Math.max(3, avance)}%` }} />
                        </div>
                        <p className="mt-1 text-xs text-slate-300">{avance >= 100 ? 'Abriendo el instalador… toca Actualizar.' : `Descargando… ${avance}%`}</p>
                    </div>
                ) : (
                    <button type="button" onClick={() => void actualizar()} className="mt-3 w-full rounded-xl bg-blue-600 py-2.5 text-sm font-bold">Actualizar</button>
                )}
                {error && <p className="mt-2 text-xs text-amber-300">{error}</p>}
            </div>
        </div>
    );
}
