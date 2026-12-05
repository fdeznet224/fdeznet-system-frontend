import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'react-hot-toast';
import { ArrowPathIcon, CheckCircleIcon, ExclamationTriangleIcon, WifiIcon } from '@heroicons/react/24/outline';
import client from '../../api/axios';
import { apiErrorMessage } from '@/utils/apiError';
import { BOTON_PRIMARIO, BOTON_SECUNDARIO, TARJETA, TITULO_SECCION } from './estilo';

/**
 * Antena de un cliente de radio ya instalado (en puente, el router del cliente hace el
 * PPPoE) → modo router como las instalaciones nuevas. El servidor entra a la
 * antena por la VPN, guarda cómo estaba y aplica la plantilla sin tocar el
 * enlace con el sector; aquí el técnico solo cambia el router (Mercusys, TP-Link…) a IP dinámica.
 */

interface Revision {
    modelo?: string | null;
    version?: string | null;
    sector?: string | null;
    senal?: number | null;
    modo: string;
    puede: boolean;
    motivo?: string | null;
    respaldo: boolean;
    modem?: { url?: string | null; responde: boolean } | null;
}

interface Estado {
    pppoe: { activo: boolean; ip?: string | null; por_antena: boolean };
    antena: { responde: boolean; ip: string };
    modem: { responde: boolean; url?: string | null };
}

type Paso = 'inicio' | 'revisando' | 'revisada' | 'confirmar' | 'aplicando' | 'esperando' | 'listo' | 'regresando';

function Punto({ ok, texto, detalle }: { ok: boolean; texto: string; detalle?: string | null }) {
    return (
        <li className="flex items-start gap-2.5 py-2">
            {ok
                ? <CheckCircleIcon className="mt-0.5 h-5 w-5 shrink-0 text-emerald-500" />
                : <ArrowPathIcon className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-slate-400" />}
            <div className="min-w-0">
                <p className={`text-sm font-semibold ${ok ? 'text-slate-900 dark:text-white' : 'text-slate-500'}`}>{texto}</p>
                {detalle && <p className="text-[11px] text-slate-500">{detalle}</p>}
            </div>
        </li>
    );
}

export default function AntenaModoRouter({ clienteId, ipAntena }: { clienteId: number; ipAntena?: string | null }) {
    const [paso, setPaso] = useState<Paso>('inicio');
    const [revision, setRevision] = useState<Revision | null>(null);
    const [estado, setEstado] = useState<Estado | null>(null);
    const [error, setError] = useState<string | null>(null);
    const vivo = useRef(true);
    useEffect(() => () => { vivo.current = false; }, []);

    const base = `/clientes/${clienteId}/antena/modo-router`;

    const revisar = async () => {
        setPaso('revisando');
        setError(null);
        try {
            const r = await client.get<{ data: Revision }>(base);
            setRevision(r.data.data);
            setPaso('revisada');
        } catch (e) {
            setError(apiErrorMessage(e, 'No se pudo entrar a la antena'));
            setPaso('inicio');
        }
    };

    const pasar = async () => {
        setPaso('aplicando');
        setError(null);
        try {
            await client.post(base, null, { timeout: 90000 });
            setEstado(null);
            setPaso('esperando');
        } catch (e) {
            setError(apiErrorMessage(e, 'No se pudo aplicar la configuración'));
            setPaso('revisada');
        }
    };

    const regresar = async () => {
        setPaso('regresando');
        setError(null);
        try {
            await client.post(`${base}/regresar`, null, { timeout: 90000 });
            toast.success('Antena regresada a como estaba. Vuelve a poner el router del cliente en PPPoE (y su VLAN si la tenía).');
            setRevision(null);
            setPaso('inicio');
        } catch (e) {
            setError(apiErrorMessage(e, 'No se pudo regresar la antena'));
            setPaso('esperando');
        }
    };

    const consultar = useCallback(async () => {
        try {
            const r = await client.get<{ data: Estado }>(`${base}/estado`);
            if (!vivo.current) return;
            setEstado(r.data.data);
            const e = r.data.data;
            if (e.pppoe.por_antena && e.antena.responde) setPaso('listo');
        } catch {
            /* el celular puede estar sin internet un momento: se vuelve a intentar */
        }
    }, [base]);

    useEffect(() => {
        if (paso !== 'esperando') return;
        const inicial = window.setTimeout(() => void consultar(), 0);
        const id = window.setInterval(() => void consultar(), 5000);
        return () => {
            window.clearTimeout(inicial);
            window.clearInterval(id);
        };
    }, [paso, consultar]);

    const ocupado = paso === 'revisando' || paso === 'aplicando' || paso === 'regresando';

    return (
        <>
            <p className={`${TITULO_SECCION} pt-2`}>Antena</p>
            <section className={`${TARJETA} space-y-3 p-4`}>
                {revision && (
                    <div className="space-y-0.5 text-sm">
                        <p className="font-semibold text-slate-900 dark:text-white">
                            {revision.modelo || 'Antena'} <span className="font-mono text-xs text-slate-500">{ipAntena}</span>
                        </p>
                        <p className="text-xs text-slate-500">
                            {revision.sector ? `Sector ${revision.sector}` : 'Sin sector'}
                            {revision.senal != null ? ` · ${revision.senal} dBm` : ''}
                            {` · ${revision.modo === 'router' ? 'modo router' : 'en puente'}`}
                        </p>
                    </div>
                )}

                {error && (
                    <p className="flex items-start gap-2 rounded-xl bg-rose-50 p-3 text-xs font-medium text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">
                        <ExclamationTriangleIcon className="h-4 w-4 shrink-0" /> {error}
                    </p>
                )}

                {(paso === 'inicio' || paso === 'revisando') && (
                    <button type="button" onClick={() => void revisar()} disabled={ocupado} className={BOTON_SECUNDARIO + ' h-11 w-full'}>
                        <ArrowPathIcon className={`h-4 w-4 ${paso === 'revisando' ? 'animate-spin' : ''}`} />
                        {paso === 'revisando' ? 'Entrando a la antena…' : 'Revisar antena'}
                    </button>
                )}

                {paso === 'revisada' && revision && (
                    revision.puede ? (
                        <>
                            <p className="rounded-xl bg-blue-50 p-3 text-xs leading-relaxed text-blue-800 dark:bg-blue-500/10 dark:text-blue-200">
                                La antena pasará a <b>modo router</b> con el PPPoE del cliente. El enlace con el sector no cambia.
                                El cliente se queda sin internet un par de minutos.
                            </p>
                            <div className="rounded-xl bg-amber-50 p-3 text-xs leading-relaxed text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
                                <p className="font-bold">1. Primero el router del cliente (Mercusys, TP-Link u otro)</p>
                                <p className="mt-0.5">Si tiene VLAN en Internet (IPTV/VLAN o VLAN ID 10), <b>quítala</b>. En Internet / WAN pon el tipo de conexión en <b>IP dinámica</b> (DHCP) → Guardar.
                                    En Mercusys está en Avanzado → Red → IPTV/VLAN; en TP-Link suele estar en Red → IPTV/VLAN o en Internet.</p>
                                <p className="mt-1">Activa también la <b>administración remota en el puerto 8080</b> para poder abrirlo desde la app.
                                    Se reinicia y se desconecta: es normal. Desde lejos hazlo antes de la antena; si no, ya no podrás entrar al router.</p>
                                {revision.modem?.url && (
                                    <a href={revision.modem.url} target="_blank" rel="noreferrer" className={BOTON_SECUNDARIO + ' mt-2 h-10 w-full'}>Abrir el router</a>
                                )}
                                <p className="mt-2 font-bold">2. Después la antena</p>
                            </div>
                            <button type="button" onClick={() => setPaso('confirmar')} className={BOTON_PRIMARIO}>Pasar a modo router</button>
                        </>
                    ) : (
                        <>
                            <p className="rounded-xl bg-amber-50 p-3 text-xs font-medium text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">{revision.motivo}</p>
                            {revision.modo === 'router' && revision.respaldo && (
                                <button type="button" onClick={() => setPaso('esperando')} className={BOTON_SECUNDARIO + ' h-11 w-full'}>Ver conexión</button>
                            )}
                        </>
                    )
                )}

                {paso === 'confirmar' && (
                    <>
                        <p className="text-sm font-semibold text-slate-900 dark:text-white">¿Ya quitaste la VLAN y pusiste IP dinámica en el router del cliente? (o estás en su casa)</p>
                        <div className="grid grid-cols-2 gap-2">
                            <button type="button" onClick={() => setPaso('revisada')} className={BOTON_SECUNDARIO + ' h-11'}>Cancelar</button>
                            <button type="button" onClick={() => void pasar()} className={BOTON_PRIMARIO}>Sí, aplicar</button>
                        </div>
                    </>
                )}

                {paso === 'aplicando' && (
                    <p className="flex items-center gap-2 text-sm font-semibold text-slate-600 dark:text-slate-300">
                        <ArrowPathIcon className="h-4 w-4 animate-spin" /> Aplicando configuración en la antena…
                    </p>
                )}

                {(paso === 'esperando' || paso === 'listo' || paso === 'regresando') && (
                    <>
                        {paso !== 'listo' && (
                            <div className="rounded-xl bg-amber-50 p-3 text-xs leading-relaxed text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
                                <p className="flex items-center gap-1.5 font-bold"><WifiIcon className="h-4 w-4" /> El router del cliente debe estar en IP dinámica y sin VLAN</p>
                                <p className="mt-1">Si sigue en PPPoE o con IPTV/VLAN, cámbialo (en casa del cliente, desde su WiFi). El WiFi no se toca.</p>
                            </div>
                        )}
                        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                            <Punto ok={Boolean(estado?.pppoe.por_antena)} texto="La antena conectó el PPPoE"
                                detalle={estado?.pppoe.por_antena ? estado.pppoe.ip : estado?.pppoe.activo ? 'Todavía conectado desde el router del cliente' : 'Esperando…'} />
                            <Punto ok={Boolean(estado?.antena.responde)} texto="Antena en su IP de administración" detalle={ipAntena} />
                            <Punto ok={Boolean(estado?.modem.responde)} texto="Acceso remoto al router (8080)"
                                detalle={estado?.modem.responde ? estado.modem.url
                                    : estado?.pppoe.por_antena && estado.pppoe.ip ? `El servidor no lo ve; prueba http://${estado.pppoe.ip}:8080` : 'Cuando el router tome IP dinámica'} />
                        </ul>
                        {paso === 'listo' && (
                            <p className="rounded-xl bg-emerald-50 p-3 text-sm font-semibold text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
                                Listo: la antena quedó en modo router.
                            </p>
                        )}
                        {estado?.modem.responde && estado.modem.url && (
                            <a href={estado.modem.url} target="_blank" rel="noreferrer" className={BOTON_SECUNDARIO + ' h-11 w-full'}>Abrir el router</a>
                        )}
                        {paso !== 'listo' && (
                            <button type="button" onClick={() => void regresar()} disabled={ocupado} className={BOTON_SECUNDARIO + ' h-11 w-full text-rose-700 dark:text-rose-300'}>
                                <ArrowPathIcon className={`h-4 w-4 ${paso === 'regresando' ? 'animate-spin' : ''}`} />
                                {paso === 'regresando' ? 'Regresando…' : 'Regresar como estaba'}
                            </button>
                        )}
                    </>
                )}
            </section>
        </>
    );
}
