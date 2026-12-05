import client from '@/api/axios';

interface AccesoEquipo { url: string; puerto: string; responde: boolean; probados: string[] }
interface AccesoAntena { url: string; router: string; expira: string }
interface AccesoRed { url: string; router: string; puente: boolean; expira: string | null }

export type TipoAcceso = 'equipo' | 'antena' | 'red';
export interface Destino { url: string; aviso?: string }

/**
 * La pestaña nueva se abre al momento del clic en una página de la propia app
 * (/abrir), y es esa página la que pide la dirección al servidor y se va al
 * equipo. Antes se abría about:blank y se llevaba desde aquí cuando respondía
 * el servidor, pero en la app instalada (y en el celular) la pestaña nueva no
 * queda bajo control de esta y se quedaba en blanco.
 */
function abrir(tipo: TipoAcceso, valor: string | number) {
    const params = new URLSearchParams({ tipo, v: String(valor) });
    window.open(`/abrir?${params.toString()}`, '_blank', 'noopener');
}

const hora = (iso: string) => new Date(iso).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });

/** ONU o router de radio por su IP: el servidor prueba el puerto de su marca
 *  (Huawei 80, ZTE 8090, radio 8080) y, si no contesta, los demás. */
export function abrirEquipo(ip: string) {
    abrir('equipo', ip.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, ''));
}

/** Antena Ubiquiti en la VLAN del MikroTik: se abre por un puente temporal del router. */
export function abrirAntena(clienteId: number) {
    abrir('antena', clienteId);
}

/** AP, PtP o switch: directo por la VPN o por un puente temporal en su MikroTik. */
export function abrirEquipoRed(equipoId: number) {
    abrir('red', equipoId);
}

/** Lo usa la página /abrir: a qué dirección ir. Lanza el error del servidor si no se puede. */
export async function resolverDestino(tipo: TipoAcceso, valor: string): Promise<Destino> {
    if (tipo === 'equipo') {
        try {
            const { data } = await client.get<AccesoEquipo>('/clientes/acceso-web', { params: { ip: valor } });
            return {
                url: data.url,
                aviso: data.responde ? undefined : `El equipo no contestó en ${data.probados.join(', ')}; se abre en el ${data.puerto}.`,
            };
        } catch {
            return { url: `http://${valor}` };
        }
    }
    if (tipo === 'antena') {
        const { data } = await client.post<{ data: AccesoAntena }>(`/clientes/${Number(valor)}/acceso-antena`);
        return { url: data.data.url, aviso: `Antena abierta por ${data.data.router} hasta las ${hora(data.data.expira)}.` };
    }
    const { data } = await client.post<AccesoRed>(`/red-inalambrica/equipos/${Number(valor)}/abrir`);
    return { url: data.url, aviso: data.puente && data.expira ? `Abierto por ${data.router} hasta las ${hora(data.expira)}.` : undefined };
}
