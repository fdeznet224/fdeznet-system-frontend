import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowPathIcon, CheckCircleIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import { BOTON_SECUNDARIO, PILDORA } from '@/components/ui/estilo';
import { calidadSenal, type Antena, type Diagnostico } from '@/native/airos';

const LECTURA_MS = 3000;
const MUESTRAS = 30;

interface Falla {
    titulo: string;
    accion: string;
    grave: boolean;
}

/** Lo que se ve mal y qué hacer, de lo más grave a lo menos. */
function fallas(d: Diagnostico, erroresNuevos: number): Falla[] {
    const lista: Falla[] = [];
    if (!d.enlazada) {
        lista.push({ titulo: 'Sin enlace al sector', accion: 'Revisa que apunte al sector, la clave WiFi y que el AP esté encendido.', grave: true });
    }
    if (d.cable.conectado && d.cable.velocidad !== null && d.cable.velocidad > 0 && d.cable.velocidad < 100) {
        lista.push({
            titulo: `El cable LAN negocia a ${d.cable.velocidad} Mbps`,
            accion: 'Revisa el conector RJ45 (ponchado o sulfatado), pares rotos o un cable muy largo, y el PoE. Debe negociar a 100 Mbps.',
            grave: true,
        });
    }
    if (d.cable.conectado && !d.cable.completo && (d.cable.velocidad || 0) > 0) {
        lista.push({ titulo: 'Cable LAN en medio dúplex', accion: 'Vuelve a ponchar los conectores: debe quedar en dúplex completo.', grave: true });
    }
    if (erroresNuevos > 0) {
        lista.push({ titulo: 'El cable LAN tiene errores', accion: 'Revisa conectores, humedad en el cable y el PoE; cambia el cable si siguen subiendo.', grave: true });
    }
    if (d.modoRed === 'router' && !d.pppoe.activo) {
        lista.push({ titulo: 'Sin PPPoE', accion: 'Revisa en el sistema que el cliente esté activo y su usuario y clave PPPoE.', grave: true });
    }
    if (d.senalLocal !== null && d.senalLocal < -70) {
        lista.push({ titulo: `Señal débil (${d.senalLocal} dBm)`, accion: 'Alinea la antena hacia el sector o revisa la línea de vista.', grave: d.senalLocal < -75 });
    }
    if (d.senalRemota !== null && d.senalRemota < -72) {
        lista.push({ titulo: `El AP recibe débil (${d.senalRemota} dBm)`, accion: 'Alinea la antena; si la local está bien, sube un poco la potencia.', grave: false });
    }
    if (d.enlazada && d.ccq !== null && d.ccq < 80) {
        lista.push({ titulo: `CCQ bajo (${d.ccq} %)`, accion: 'Hay interferencia u obstrucción: alinea o revisa árboles y construcciones en el camino.', grave: false });
    }
    if (d.enlazada && d.capacidadAirmax !== null && d.capacidadAirmax < 30) {
        lista.push({ titulo: `Capacidad airMAX baja (${d.capacidadAirmax} %)`, accion: 'El enlace va lento: alinea mejor o revisa interferencia en el sector.', grave: false });
    }
    if (d.encendidaSeg !== null && d.encendidaSeg < 600) {
        lista.push({ titulo: 'La antena se reinició hace poco', accion: 'Si pasa seguido, revisa el PoE, el eliminador y la corriente del cliente.', grave: false });
    }
    return lista.sort((a, b) => Number(b.grave) - Number(a.grave));
}

function tiempo(seg: number | null): string {
    if (seg === null) return '—';
    const d = Math.floor(seg / 86400);
    const h = Math.floor((seg % 86400) / 3600);
    const m = Math.floor((seg % 3600) / 60);
    if (d > 0) return `${d} d ${h} h`;
    if (h > 0) return `${h} h ${m} min`;
    return `${m} min`;
}

function velocidad(kbps: number): string {
    return kbps >= 1000 ? `${(kbps / 1000).toFixed(1)} Mbps` : `${Math.round(kbps)} kbps`;
}

function Barra({ valor, tono }: { valor: number | null; tono: 'verde' | 'ambar' | 'rojo' }) {
    const color = tono === 'verde' ? 'bg-emerald-500' : tono === 'ambar' ? 'bg-amber-500' : 'bg-rose-500';
    return (
        <span className="mt-1 block h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
            <span className={`block h-full rounded-full transition-all duration-700 ${color}`} style={{ width: `${Math.max(0, Math.min(100, valor || 0))}%` }} />
        </span>
    );
}

const tonoPorcentaje = (v: number | null, bien = 80, regular = 50) => (v === null ? 'rojo' : v >= bien ? 'verde' : v >= regular ? 'ambar' : 'rojo');

function Grafica({ puntos, color }: { puntos: number[]; color: string }) {
    const max = Math.max(1, ...puntos);
    const ancho = 100;
    const paso = ancho / Math.max(1, MUESTRAS - 1);
    const inicio = MUESTRAS - puntos.length;
    const linea = puntos.map((v, i) => `${((inicio + i) * paso).toFixed(1)},${(28 - (v / max) * 26).toFixed(1)}`).join(' ');
    return (
        <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="h-10 w-full">
            {puntos.length > 1 && <polyline points={linea} fill="none" stroke={color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />}
        </svg>
    );
}

function Tarjeta({ titulo, extra, children }: { titulo: string; extra?: React.ReactNode; children: React.ReactNode }) {
    return (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">{titulo}</h2>
                {extra}
            </div>
            {children}
        </section>
    );
}

function Fila({ nombre, valor, tono }: { nombre: string; valor: React.ReactNode; tono?: 'verde' | 'ambar' | 'rojo' }) {
    const color = tono === 'verde' ? 'text-emerald-600 dark:text-emerald-400' : tono === 'ambar' ? 'text-amber-600 dark:text-amber-400'
        : tono === 'rojo' ? 'text-rose-600 dark:text-rose-400' : 'text-slate-900 dark:text-white';
    return (
        <div className="flex items-center justify-between gap-3 py-1.5 text-sm">
            <span className="text-slate-500 dark:text-slate-400">{nombre}</span>
            <span className={`text-right font-semibold ${color}`}>{valor}</span>
        </div>
    );
}

/** Revisión de una antena ya instalada: fallas, cable LAN, enlace, servicio y tráfico. */
export default function RevisionAntena({ antena, onAlinear, onReconfigurar, compacta = false }: {
    antena: Antena;
    onAlinear?: () => void;
    onReconfigurar?: () => void;
    /** Dentro de la instalación: sin encabezado del equipo. */
    compacta?: boolean;
}) {
    const [d, setD] = useState<Diagnostico | null>(null);
    const [sinRespuesta, setSinRespuesta] = useState(false);
    const [bajada, setBajada] = useState<number[]>([]);
    const [subida, setSubida] = useState<number[]>([]);
    const [erroresNuevos, setErroresNuevos] = useState(0);
    const anterior = useRef<{ t: number; bajada: number; subida: number } | null>(null);
    const erroresIniciales = useRef<number | null>(null);

    const leer = useCallback(async () => {
        try {
            const actual = await antena.diagnostico();
            const ahora = Date.now();
            const previo = anterior.current;
            if (previo && actual.bytes.bajada >= previo.bajada && actual.bytes.subida >= previo.subida) {
                const seg = Math.max(0.5, (ahora - previo.t) / 1000);
                setBajada((l) => [...l, ((actual.bytes.bajada - previo.bajada) * 8) / 1000 / seg].slice(-MUESTRAS));
                setSubida((l) => [...l, ((actual.bytes.subida - previo.subida) * 8) / 1000 / seg].slice(-MUESTRAS));
            }
            anterior.current = { t: ahora, ...actual.bytes };
            if (erroresIniciales.current === null) erroresIniciales.current = actual.cable.errores;
            setErroresNuevos(Math.max(0, actual.cable.errores - erroresIniciales.current));
            setD(actual);
            setSinRespuesta(false);
        } catch {
            setSinRespuesta(true);
        }
    }, [antena]);

    useEffect(() => {
        const primera = window.setTimeout(() => void leer(), 0);
        const id = window.setInterval(() => void leer(), LECTURA_MS);
        return () => { window.clearTimeout(primera); window.clearInterval(id); };
    }, [leer]);

    if (!d) {
        return (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
                <ArrowPathIcon className="h-8 w-8 animate-spin text-blue-600" />
                <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">{sinRespuesta ? 'La antena no responde, reintentando…' : 'Revisando la antena…'}</p>
            </div>
        );
    }

    const problemas = fallas(d, erroresNuevos);
    const local = calidadSenal(d.senalLocal);
    const remota = calidadSenal(d.senalRemota);
    const cableBien = d.cable.conectado && (d.cable.velocidad || 0) >= 100 && d.cable.completo && erroresNuevos === 0;

    return (
        <div className="flex flex-col gap-3">
            {compacta && <p className="text-sm font-bold text-slate-900 dark:text-white">Revisión del equipo</p>}
            {!compacta && <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                    <p className="truncate text-lg font-bold text-slate-900 dark:text-white">{d.nombre || 'Antena'}</p>
                    <p className="truncate text-xs text-slate-500">{d.modelo} · {d.mac}</p>
                    <p className="text-xs text-slate-500">Encendida hace {tiempo(d.encendidaSeg)}</p>
                </div>
                <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${sinRespuesta ? PILDORA.ambar : PILDORA.verde}`}>
                    {sinRespuesta ? 'Reconectando…' : '● En vivo'}
                </span>
            </div>}

            {problemas.length === 0 ? (
                <div className="flex items-center gap-3 rounded-2xl bg-emerald-50 p-4 dark:bg-emerald-500/10">
                    <CheckCircleIcon className="h-8 w-8 shrink-0 text-emerald-600" />
                    <div>
                        <p className="font-bold text-emerald-700 dark:text-emerald-400">Todo bien</p>
                        <p className="text-xs text-emerald-700/80 dark:text-emerald-300/80">Cable, enlace y servicio sin fallas.</p>
                    </div>
                </div>
            ) : (
                <div className="flex flex-col gap-2">
                    {problemas.map((f) => (
                        <div key={f.titulo} className={`flex gap-3 rounded-2xl p-3 ${f.grave ? 'bg-rose-50 dark:bg-rose-500/10' : 'bg-amber-50 dark:bg-amber-500/10'}`}>
                            <ExclamationTriangleIcon className={`h-5 w-5 shrink-0 ${f.grave ? 'text-rose-600' : 'text-amber-600'}`} />
                            <div>
                                <p className={`text-sm font-bold ${f.grave ? 'text-rose-700 dark:text-rose-300' : 'text-amber-800 dark:text-amber-200'}`}>{f.titulo}</p>
                                <p className={`text-xs ${f.grave ? 'text-rose-700/80 dark:text-rose-300/80' : 'text-amber-800/80 dark:text-amber-200/80'}`}>{f.accion}</p>
                            </div>
                        </div>
                    ))}
                </div>
            )}

            <Tarjeta titulo="Enlace" extra={<span className="truncate text-xs text-slate-500">{d.sector}</span>}>
                {d.enlazada ? (
                    <>
                        {d.ap && <p className="mb-3 text-xs text-slate-500">AP <b className="text-slate-800 dark:text-slate-100">{d.ap.nombre || d.ap.modelo}</b>{d.ap.modelo && d.ap.nombre ? ` · ${d.ap.modelo}` : ''}</p>}
                        <div className="grid grid-cols-2 gap-3 text-center">
                            {([['Antena recibe', d.senalLocal, local, d.rxMbps], ['AP recibe', d.senalRemota, remota, d.txMbps]] as const).map(([nombre, dbm, cal, mbps]) => (
                                <div key={nombre} className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
                                    <p className="text-[11px] text-slate-500">{nombre}</p>
                                    <p className="text-2xl font-bold tabular-nums text-slate-900 dark:text-white">{dbm ?? '—'}<span className="text-xs font-semibold text-slate-500"> dBm</span></p>
                                    <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${PILDORA[cal.tono]}`}>{cal.texto}</span>
                                    <p className="mt-1 text-xs text-slate-500">{mbps ?? '—'} Mbps</p>
                                </div>
                            ))}
                        </div>
                        <div className="mt-3 grid grid-cols-3 gap-3 text-xs">
                            {([['CCQ', d.ccq], ['Calidad', d.calidadAirmax], ['Capacidad', d.capacidadAirmax]] as const).map(([nombre, v]) => (
                                <div key={nombre}>
                                    <div className="flex justify-between"><span className="text-slate-500">{nombre}</span><b className="tabular-nums text-slate-900 dark:text-white">{v ?? '—'} %</b></div>
                                    <Barra valor={v} tono={tonoPorcentaje(v, nombre === 'Capacidad' ? 50 : 80, nombre === 'Capacidad' ? 30 : 50)} />
                                </div>
                            ))}
                        </div>
                        <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
                            <Fila nombre="Distancia" valor={d.distanciaM ? (d.distanciaM >= 1000 ? `${(d.distanciaM / 1000).toFixed(1)} km` : `${d.distanciaM} m`) : 'Muy cerca'} />
                            <Fila nombre="Frecuencia" valor={`${d.frecuencia || '—'} · ${d.anchoCanal ?? '—'} MHz`} />
                            <Fila nombre="Potencia" valor={`${d.potencia ?? '—'} dBm`} />
                            <Fila nombre="Enlazada desde hace" valor={tiempo(d.enlaceSeg)} />
                        </div>
                        {onAlinear && <button type="button" onClick={onAlinear} className={`${BOTON_SECUNDARIO} mt-3 w-full`}>Alinear antena</button>}
                    </>
                ) : (
                    <p className="text-sm text-rose-600">Sin enlace al sector.</p>
                )}
            </Tarjeta>

            <Tarjeta titulo="Cable LAN" extra={<span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${PILDORA[cableBien ? 'verde' : 'rojo']}`}>{cableBien ? 'Bien' : 'Revisar'}</span>}>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    <Fila nombre="Conexión" valor={d.cable.conectado ? 'Conectado' : 'Sin cable'} tono={d.cable.conectado ? 'verde' : 'rojo'} />
                    <Fila nombre="Velocidad" valor={d.cable.velocidad ? `${d.cable.velocidad} Mbps` : '—'} tono={(d.cable.velocidad || 0) >= 100 ? 'verde' : 'rojo'} />
                    <Fila nombre="Dúplex" valor={d.cable.completo ? 'Completo' : 'Medio'} tono={d.cable.completo ? 'verde' : 'rojo'} />
                    <Fila nombre="Errores nuevos" valor={erroresNuevos} tono={erroresNuevos === 0 ? 'verde' : 'rojo'} />
                </div>
            </Tarjeta>

            <Tarjeta titulo="Servicio">
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {d.modoRed === 'router' && <Fila nombre="PPPoE" valor={d.pppoe.activo ? `Conectado · ${d.pppoe.ip}` : 'Sin conexión'} tono={d.pppoe.activo ? 'verde' : 'rojo'} />}
                    <Fila nombre="Modo" valor={d.modoRed === 'router' ? 'Router' : 'Puente'} />
                    {d.ipAdmin && <Fila nombre="IP de administración" valor={<span className="font-mono">{d.ipAdmin}</span>} />}
                    {d.ipLan && <Fila nombre="IP hacia el módem" valor={<span className="font-mono">{d.ipLan}</span>} />}
                </div>
                <div className="mt-3 grid grid-cols-2 gap-3">
                    {([['Bajada', bajada, '#0284c7'], ['Subida', subida, '#9333ea']] as const).map(([nombre, puntos, color]) => (
                        <div key={nombre}>
                            <p className="text-[11px] text-slate-500">{nombre}</p>
                            <p className="text-lg font-bold tabular-nums" style={{ color }}>{puntos.length ? velocidad(puntos[puntos.length - 1]) : '—'}</p>
                            <Grafica puntos={puntos} color={color} />
                        </div>
                    ))}
                </div>
            </Tarjeta>

            {onReconfigurar && <button type="button" onClick={onReconfigurar} className="text-xs font-semibold text-slate-500">Configurar desde cero (otro sector)</button>}
        </div>
    );
}
