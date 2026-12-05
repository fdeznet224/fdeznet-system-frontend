import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowPathIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import { apiErrorMessage } from '@/utils/apiError';
import { resolverDestino, type TipoAcceso } from '@/utils/accesoRemoto';

const TIPOS: TipoAcceso[] = ['equipo', 'antena', 'red'];
const ESPERA_AVISO_MS = 1200;

/** Pestaña que abre la app al tocar una IP, una antena o un equipo de red: pide la dirección y se va. */
export default function AbrirEquipo() {
    const [params] = useSearchParams();
    const tipo = params.get('tipo') as TipoAcceso | null;
    const valor = (params.get('v') || '').trim();
    const valido = Boolean(tipo && TIPOS.includes(tipo) && valor);
    const [falla, setError] = useState<string | null>(null);
    const error = valido ? falla : 'Falta qué equipo abrir.';
    const [aviso, setAviso] = useState<string | null>(null);
    const [destino, setDestino] = useState<string | null>(null);

    useEffect(() => {
        if (!valido || !tipo) return;
        let vivo = true;
        resolverDestino(tipo, valor)
            .then(({ url, aviso: nota }) => {
                if (!vivo) return;
                setDestino(url);
                if (nota) {
                    setAviso(nota);
                    window.setTimeout(() => window.location.replace(url), ESPERA_AVISO_MS);
                } else {
                    window.location.replace(url);
                }
            })
            .catch((e) => vivo && setError(apiErrorMessage(e, 'No se pudo abrir el equipo')));
        return () => { vivo = false; };
    }, [valido, tipo, valor]);

    return (
        <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6 dark:bg-slate-950">
            <div className="w-full max-w-sm space-y-3 rounded-2xl bg-white p-5 text-center shadow-sm dark:bg-slate-900">
                {error ? (
                    <>
                        <ExclamationTriangleIcon className="mx-auto h-8 w-8 text-rose-500" />
                        <p className="text-sm font-semibold text-slate-900 dark:text-white">{error}</p>
                        <button type="button" onClick={() => window.close()} className="text-xs font-semibold text-slate-500 underline">Cerrar pestaña</button>
                    </>
                ) : (
                    <>
                        <ArrowPathIcon className="mx-auto h-8 w-8 animate-spin text-blue-500" />
                        <p className="text-sm font-semibold text-slate-900 dark:text-white">Abriendo el equipo…</p>
                        {aviso && <p className="text-xs text-amber-700 dark:text-amber-300">{aviso}</p>}
                        {destino && <a href={destino} className="block break-all text-xs font-mono text-blue-600 underline">{destino}</a>}
                    </>
                )}
            </div>
        </div>
    );
}
