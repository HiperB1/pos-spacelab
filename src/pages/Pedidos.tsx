import { useState, useMemo, useRef } from 'react';
import { getFacturas, getDomiciliarios, addDomiciliario, despacharFactura, deleteDomiciliario, updateDomiciliario, getMotivoNoBorrarDomiciliario, getSaldosDomiciliarios, getFacturasDomiciliario, registrarAbono, getAbonosDomiciliario, descartarDomiciliosPendientes } from '../lib/database';
import { calcularSaldo, calcularExcedente, estadoFacturas, montoSeleccion, construirAbonoPorFacturas, validarAbonoManual } from '../lib/abonos';
import { esDomicilioPendiente, domiciliosPendientes } from '../lib/despacho';
import type { Abono, Domiciliario } from '../lib/types';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import { Input } from '../components/ui/Input';
import { Badge } from '../components/ui/Badge';
import { DataTable, DataTableColumn } from '../components/ui/DataTable';
import { toast } from '../lib/toast';
import { prepararImagen, LIMITE_COMPROBANTE } from '../lib/imagenes';
import { 
  Truck, 
  Package, 
  Clock, 
  CheckCircle, 
  UserPlus, 
  Trash2,
  Calendar,
  User,
  Search,
  MapPin,
  Phone,
  DollarSign,
  Wallet,
  ImagePlus,
  History,
  Eraser,
  AlertTriangle
} from 'lucide-react';

const formatCurrency = (value: number) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(value);

export function Pedidos() {
  const [tab, setTab] = useState<'pendientes' | 'despachados' | 'saldos'>('pendientes');
  const [showDispatchModal, setShowDispatchModal] = useState<any>(null);
  const [showDomiManager, setShowDomiManager] = useState(false);
  const [showAbonoModal, setShowAbonoModal] = useState<any>(null);
  const [showComprobante, setShowComprobante] = useState<string | null>(null);
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [newDomi, setNewDomi] = useState({ nome: '', telefono: '', placa: '' });
  const [selectedDomiId, setSelectedDomiId] = useState('');
  const [search, setSearch] = useState('');
  const [abonoData, setAbonoData] = useState({ monto: '', nota: '', comprobante: '' });
  // Facturas marcadas en el modal de abono: solo selección en la UI hasta pulsar Guardar.
  const [seleccion, setSeleccion] = useState<Set<string>>(new Set());
  // Abono manual que supera el saldo, esperando confirmación.
  const [abonoExcedido, setAbonoExcedido] = useState<{ abono: Omit<Abono, 'id'>; exceso: number } | null>(null);
  const [showLimpiar, setShowLimpiar] = useState(false);
  // Mensajero que se quiere borrar; `motivo` explica por qué no se puede, si es el caso.
  const [borrarDomi, setBorrarDomi] = useState<{ domi: Domiciliario; motivo: string | null } | null>(null);
  const [procesandoImagen, setProcesandoImagen] = useState(false);
  // Descarta el resultado si mientras tanto se cerró el modal o se eligió otra imagen.
  const imagenEnCursoRef = useRef(0);

  const facturas = useMemo(() => getFacturas(), [showDispatchModal, refreshTrigger]);
  const todosDomiciliarios = useMemo(() => [...getDomiciliarios()], [showDomiManager, showDispatchModal, refreshTrigger]);
  const domiciliarios = todosDomiciliarios.filter(d => d.activo !== false);
  const domiciliariosBorrados = todosDomiciliarios.filter(d => d.activo === false);
  const saldos = useMemo(() => getSaldosDomiciliarios(), [showDispatchModal, showAbonoModal, refreshTrigger]);
  const facturasDomi = useMemo(() => showAbonoModal ? getFacturasDomiciliario(showAbonoModal.domiciliario.id) : [], [showAbonoModal, refreshTrigger]);
  const abonosDomi = useMemo(() => showAbonoModal ? getAbonosDomiciliario(showAbonoModal.domiciliario.id) : [], [showAbonoModal, refreshTrigger]);

  const estadosDomi = useMemo(() => estadoFacturas(facturasDomi, abonosDomi), [facturasDomi, abonosDomi]);
  const saldoDomi = useMemo(() => calcularSaldo(facturasDomi, abonosDomi), [facturasDomi, abonosDomi]);
  const excedenteDomi = useMemo(() => calcularExcedente(facturasDomi, abonosDomi), [facturasDomi, abonosDomi]);
  const pendientesDomi = estadosDomi.filter(e => !e.pagada).length;
  const montoSeleccionado = montoSeleccion(estadosDomi, seleccion);
  const pendientesDespacho = useMemo(() => domiciliosPendientes(facturas), [facturas]);

  const cerrarAbonoModal = () => {
    imagenEnCursoRef.current++;
    setProcesandoImagen(false);
    setShowAbonoModal(null);
    setSeleccion(new Set());
    setAbonoData({ monto: '', nota: '', comprobante: '' });
    setAbonoExcedido(null);
  };

  const toggleSeleccion = (id: string) => {
    setSeleccion(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const guardarAbono = (abono: Omit<Abono, 'id'>) => {
    registrarAbono(abono);
    toast.success(`Abono de ${formatCurrency(abono.monto)} registrado`);
    setSeleccion(new Set());
    setAbonoData({ monto: '', nota: '', comprobante: '' });
    setAbonoExcedido(null);
    setRefreshTrigger(prev => prev + 1);
  };

  const handleGuardarAbono = (e: React.FormEvent) => {
    e.preventDefault();
    if (!showAbonoModal) return;
    const domiId = showAbonoModal.domiciliario.id;
    const fecha = new Date().toISOString();

    if (seleccion.size > 0) {
      const abono = construirAbonoPorFacturas(domiId, estadosDomi, seleccion, fecha, {
        nota: abonoData.nota,
        comprobante: abonoData.comprobante,
      });
      if (!abono) {
        toast.error('Las facturas seleccionadas ya están pagadas');
        return;
      }
      guardarAbono(abono);
      return;
    }

    const v = validarAbonoManual(abonoData.monto, saldoDomi);
    if (!v.ok) {
      toast.error(v.error);
      return;
    }
    const abono: Omit<Abono, 'id'> = {
      domiciliario_id: domiId,
      monto: v.monto,
      fecha,
      nota: abonoData.nota.trim() || 'Abono manual',
      ...(abonoData.comprobante ? { comprobante: abonoData.comprobante } : {}),
    };
    if (v.excede) {
      setAbonoExcedido({ abono, exceso: v.exceso });
      return;
    }
    guardarAbono(abono);
  };

  const handleComprobante = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    const turno = ++imagenEnCursoRef.current;
    setProcesandoImagen(true);
    try {
      const comprobante = await prepararImagen(file, LIMITE_COMPROBANTE);
      if (turno !== imagenEnCursoRef.current) return;
      setAbonoData(prev => ({ ...prev, comprobante }));
    } catch (error) {
      if (turno !== imagenEnCursoRef.current) return;
      input.value = '';
      setAbonoData(prev => ({ ...prev, comprobante: '' }));
      toast.error(`No se adjuntó el comprobante. ${(error as Error).message}`);
    } finally {
      if (turno === imagenEnCursoRef.current) setProcesandoImagen(false);
    }
  };

  const handleLimpiarPendientes = () => {
    const n = descartarDomiciliosPendientes(pendientesDespacho.map(f => f.id));
    setShowLimpiar(false);
    setRefreshTrigger(prev => prev + 1);
    toast.success(`${n} domicilio${n !== 1 ? 's' : ''} quitado${n !== 1 ? 's' : ''} de la lista de despacho`);
  };

  const filtrados = useMemo(() => {
    return facturas.filter(f => {
      if (f.estado !== 'activa') return false;
      const matchStatus = tab === 'pendientes' 
        ? esDomicilioPendiente(f)
        : (f.estado_entrega === 'en_despacho' || (f.estado_entrega as string) === 'despachado');
      
      const matchSearch = search === '' || 
        f.numero.toLowerCase().includes(search.toLowerCase()) ||
        f.cliente_nome.toLowerCase().includes(search.toLowerCase());

      return matchStatus && matchSearch;
    });
  }, [facturas, tab, search]);

  const handleCreateDomi = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDomi.nome || !newDomi.telefono) return;
    addDomiciliario({ ...newDomi, activo: true });
    setNewDomi({ nome: '', telefono: '', placa: '' });
    setRefreshTrigger(prev => prev + 1);
    toast.success('Domiciliario registrado');
  };

  const handleBorrarDomi = () => {
    if (!borrarDomi) return;
    try {
      deleteDomiciliario(borrarDomi.domi.id);
      toast.success('Mensajero borrado. Su historial se conserva.');
    } catch (error) {
      toast.error((error as Error).message);
    }
    setBorrarDomi(null);
    setRefreshTrigger(prev => prev + 1);
  };

  const handleReactivarDomi = (d: Domiciliario) => {
    updateDomiciliario(d.id, { activo: true });
    setRefreshTrigger(prev => prev + 1);
    toast.success(`${d.nome} vuelve a estar activo`);
  };

  const handleDispatch = () => {
    if (!selectedDomiId || !showDispatchModal) {
      toast.error('Selecciona un domiciliario');
      return;
    }
    try {
      despacharFactura(showDispatchModal.id, selectedDomiId);
    } catch (error) {
      toast.error((error as Error).message);
      return;
    }
    toast.success(`Pedido ${showDispatchModal.numero} despachado`);
    setShowDispatchModal(null);
    setSelectedDomiId('');
  };

  const columns: DataTableColumn<any>[] = [
    { key: 'numero', header: 'Factura #', sortable: true },
    { key: 'fecha', header: 'Fecha', render: (f) => new Date(f.fecha).toLocaleDateString('es-CO') },
    { 
      key: 'cliente_nome', 
      header: 'Cliente', 
      render: (f) => (
        <div className="flex flex-col">
          <span className="font-bold text-white uppercase">{f.cliente_nome}</span>
          <span className="text-[10px] text-white/40 flex items-center gap-1">
            <MapPin className="w-3 h-3" /> {f.cliente_direccion}
          </span>
        </div>
      ) 
    },
    { 
      key: 'domiciliario', 
      header: 'Mensajero', 
      render: (f) => tab === 'despachados' ? (
        <div className="flex items-center gap-2 text-indigo-400 font-medium">
          <Truck className="w-4 h-4" />
          <span>{f.domiciliario_nome}</span>
        </div>
      ) : '--'
    },
    {
      key: 'acciones',
      header: '',
      render: (f) => (
        <div className="flex justify-end gap-2">
          {tab === 'pendientes' ? (
            <Button size="sm" onClick={() => setShowDispatchModal(f)}>
              <Truck className="w-4 h-4 mr-2" /> Despachar
            </Button>
          ) : (
            <Badge variant="success" className="flex items-center gap-1">
              <CheckCircle className="w-3 h-3" /> Despachado
            </Badge>
          )}
        </div>
      )
    }
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-xl bg-indigo-500/10 text-indigo-400">
            <Truck className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-2xl font-bold text-white">Gestión de Pedidos</h2>
            <p className="text-sm text-white/40">Control de entregas y domiciliarios</p>
          </div>
        </div>
        <Button variant="secondary" onClick={() => setShowDomiManager(true)}>
          <UserPlus className="w-4 h-4 mr-2" /> Gestionar Mensajeros
        </Button>
      </div>

      {/* Tabs & Search */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white/5 p-2 rounded-2xl border border-white/5">
        <div className="flex gap-1">
          <button 
            onClick={() => setTab('pendientes')}
            className={`px-6 py-2 rounded-xl text-sm font-bold transition-all flex items-center gap-2 ${tab === 'pendientes' ? 'bg-indigo-500 text-white' : 'text-white/40 hover:text-white'}`}
          >
            <Clock className="w-4 h-4" /> Pendientes
            <Badge variant={tab === 'pendientes' ? 'info' : 'warning'}>{pendientesDespacho.length}</Badge>
          </button>
          <button 
            onClick={() => setTab('despachados')}
            className={`px-6 py-2 rounded-xl text-sm font-bold transition-all flex items-center gap-2 ${tab === 'despachados' ? 'bg-emerald-500 text-white' : 'text-white/40 hover:text-white'}`}
          >
            <CheckCircle className="w-4 h-4" /> Despachados
          </button>
          <button 
            onClick={() => setTab('saldos')}
            className={`px-6 py-2 rounded-xl text-sm font-bold transition-all flex items-center gap-2 ${tab === 'saldos' ? 'bg-amber-500 text-white' : 'text-white/40 hover:text-white'}`}
          >
            <Wallet className="w-4 h-4" /> Saldos
          </button>
        </div>
        {tab === 'pendientes' && (
          <Button
            variant="secondary"
            size="sm"
            disabled={pendientesDespacho.length === 0}
            onClick={() => setShowLimpiar(true)}
            title="Quitar de la lista de despacho los domicilios que no se van a despachar (las facturas no se anulan)"
          >
            <Eraser className="w-4 h-4 mr-2" /> Limpiar no despachados
          </Button>
        )}
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-white/20" />
          <input 
            className="w-full pl-10 pr-4 py-2 bg-white/5 border border-white/10 rounded-xl text-sm focus:border-indigo-500/50 outline-none transition-colors text-white"
            placeholder="Buscar por factura o cliente..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {/* Table */}
      {tab !== 'saldos' && (
        <div className="card overflow-hidden">
          <DataTable
            data={filtrados}
            columns={columns}
            keyField="id"
            paginated
            pageSize={10}
          />
        </div>
      )}

      {/* Tab Saldos */}
      {tab === 'saldos' && (
        <div className="space-y-6">
          {saldos.length === 0 ? (
            <div className="text-center py-12 text-white/40 italic">
              No hay mensajeros con saldo pendiente
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {saldos.map(({ domiciliario, saldoPendiente, facturasPendientes }) => (
                <div 
                  key={domiciliario.id} 
                  className={`card p-6 border-2 transition-all hover:scale-[1.02] cursor-pointer ${saldoPendiente > 0 ? 'border-amber-500/30 hover:border-amber-500/60' : 'border-emerald-500/30 hover:border-emerald-500/60'}`}
                  onClick={() => setShowAbonoModal({ domiciliario, saldoPendiente, facturasPendientes })}
                >
                  <div className="flex items-start justify-between mb-4">
                    <div className="flex items-center gap-3">
                      <div className={`w-12 h-12 rounded-xl flex items-center justify-center font-bold text-lg ${saldoPendiente > 0 ? 'bg-amber-500/10 text-amber-400' : 'bg-emerald-500/10 text-emerald-400'}`}>
                        {domiciliario.nome.charAt(0)}
                      </div>
                      <div>
                        <h3 className="font-bold text-white text-lg">{domiciliario.nome}</h3>
                        <p className="text-xs text-white/40 flex items-center gap-1">
                          <Phone className="w-3 h-3" /> {domiciliario.telefono}
                        </p>
                      </div>
                    </div>
                  </div>
                  
                  <div className="flex items-center justify-between">
                    <div>
                      {saldoPendiente > 0 ? (
                        <>
                          <p className="text-xs text-white/40 uppercase tracking-wider">Saldo Pendiente</p>
                          <p className="text-2xl font-bold text-amber-400">{formatCurrency(saldoPendiente)}</p>
                          <p className="text-xs text-white/40 mt-1">{facturasPendientes} factura{facturasPendientes !== 1 ? 's' : ''} pendiente{facturasPendientes !== 1 ? 's' : ''}</p>
                        </>
                      ) : (
                        <div className="flex items-center gap-2 text-emerald-400">
                          <CheckCircle className="w-5 h-5" />
                          <span className="font-bold">Al día</span>
                        </div>
                      )}
                    </div>
                    {saldoPendiente > 0 && (
                      <Button size="sm" variant="secondary">
                        <DollarSign className="w-4 h-4 mr-1" /> Abonar
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Modal Dispatch */}
      <Modal show={!!showDispatchModal} onClose={() => setShowDispatchModal(null)} title="Despachar Pedido" size="md">
        <div className="space-y-6">
          <div className="bg-indigo-500/10 p-4 rounded-2xl border border-indigo-500/20">
            <h4 className="text-xs font-bold text-indigo-400 uppercase tracking-widest mb-2">Información del Envío</h4>
            <div className="space-y-1">
              <p className="text-lg font-bold text-white">Factura {showDispatchModal?.numero}</p>
              <div className="flex items-center gap-2 text-white/60 text-sm">
                <User className="w-4 h-4" /> {showDispatchModal?.cliente_nome}
              </div>
              <div className="flex items-center gap-2 text-white/60 text-sm">
                <MapPin className="w-4 h-4 text-red-400" /> {showDispatchModal?.cliente_direccion}
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <label className="text-sm font-bold text-white/40">Seleccionar Mensajero Encargado</label>
            <div className="grid grid-cols-1 gap-2 max-h-[300px] overflow-y-auto pr-2">
              {domiciliarios.length > 0 ? domiciliarios.map(d => (
                <button
                  key={d.id}
                  onClick={() => setSelectedDomiId(d.id)}
                  className={`flex items-center justify-between p-4 rounded-2xl border transition-all ${selectedDomiId === d.id ? 'bg-indigo-500 border-indigo-500 text-white' : 'bg-white/5 border-white/10 text-white/60 hover:bg-white/10'}`}
                >
                  <div className="flex items-center gap-3 text-left">
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${selectedDomiId === d.id ? 'bg-white/20' : 'bg-white/5'}`}>
                      <Truck className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="font-bold">{d.nome}</p>
                      <p className="text-[10px] opacity-60">Placa: {d.placa || 'N/A'}</p>
                    </div>
                  </div>
                  {selectedDomiId === d.id && <CheckCircle className="w-5 h-5" />}
                </button>
              )) : (
                <div className="text-center py-8 text-white/20 italic">No hay mensajeros registrados</div>
              )}
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-4">
            <Button variant="secondary" onClick={() => setShowDispatchModal(null)}>Cancelar</Button>
            <Button size="lg" disabled={!selectedDomiId} onClick={handleDispatch}>
              Confirmar Despacho
            </Button>
          </div>
        </div>
      </Modal>

      {/* Modal Manager Domiciliarios */}
      <Modal show={showDomiManager} onClose={() => setShowDomiManager(false)} title="Gestionar Mensajeros" size="xl">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          {/* Form */}
          <div className="space-y-4">
            <h4 className="text-sm font-bold text-white/40 uppercase tracking-widest">Registrar Nuevo Mensajero</h4>
            <form onSubmit={handleCreateDomi} className="space-y-4 bg-white/5 p-6 rounded-3xl border border-white/5">
              <Input label="Nombre Completo" value={newDomi.nome} onChange={e => setNewDomi({...newDomi, nome: e.target.value})} required />
              <div className="grid grid-cols-2 gap-4">
                <Input label="Teléfono / Celular" value={newDomi.telefono} onChange={e => setNewDomi({...newDomi, telefono: e.target.value})} required />
                <Input label="Placa Vehículo" value={newDomi.placa} onChange={e => setNewDomi({...newDomi, placa: e.target.value})} />
              </div>
              <Button type="submit" className="w-full">
                <UserPlus className="w-4 h-4 mr-2" /> Agregar Mensajero
              </Button>
            </form>
          </div>

          {/* List */}
          <div className="space-y-4">
            <h4 className="text-sm font-bold text-white/40 uppercase tracking-widest">Lista de Mensajeros Activos</h4>
            <div className="space-y-2 max-h-[400px] overflow-y-auto pr-2">
              {domiciliarios.map(d => (
                <div key={d.id} className="flex items-center justify-between p-4 bg-white/5 rounded-2xl border border-white/5">
                  <div className="flex items-center gap-3">
                     <div className="w-10 h-10 rounded-xl bg-indigo-500/10 text-indigo-400 flex items-center justify-center font-bold">
                       {d.nome.charAt(0)}
                     </div>
                     <div>
                       <p className="text-sm font-bold text-white">{d.nome}</p>
                       <p className="text-[10px] text-white/40 flex items-center gap-1">
                         <Phone className="w-3 h-3" /> {d.telefono} • <Truck className="w-3 h-3" /> {d.placa || 'N/A'}
                       </p>
                     </div>
                  </div>
                  <button title="Borrar mensajero" onClick={() => setBorrarDomi({ domi: d, motivo: getMotivoNoBorrarDomiciliario(d.id) })} className="text-white/20 hover:text-red-400 p-2 transition-colors">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
              {domiciliarios.length === 0 && (
                <div className="text-center py-12 text-white/20 italic">No hay mensajeros registrados todavía</div>
              )}
            </div>
            {domiciliariosBorrados.length > 0 && (
              <details className="text-sm text-white/40">
                <summary className="cursor-pointer">Mensajeros borrados ({domiciliariosBorrados.length})</summary>
                <p className="text-xs mt-2">Reactiva uno para ver sus facturas y abonos en Saldos.</p>
                <div className="space-y-2 mt-2 max-h-[160px] overflow-y-auto pr-2">
                  {domiciliariosBorrados.map(d => (
                    <div key={d.id} className="flex items-center justify-between px-4 py-2 bg-white/5 rounded-xl">
                      <span>{d.nome}</span>
                      <Button size="sm" variant="secondary" onClick={() => handleReactivarDomi(d)}>Reactivar</Button>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </div>
        </div>
      </Modal>

      {/* Modal Abonar */}
      <Modal show={!!showAbonoModal} onClose={cerrarAbonoModal} title={`Abono - ${showAbonoModal?.domiciliario?.nome}`} size="xl">
        <div className="space-y-6">
          <div className="flex items-center justify-between bg-amber-500/10 p-4 rounded-2xl border border-amber-500/20">
            <div>
              <p className="text-xs text-amber-400 uppercase tracking-wider">Saldo Pendiente</p>
              <p className="text-3xl font-bold text-white">{formatCurrency(saldoDomi)}</p>
              {excedenteDomi > 0 && (
                <p className="text-xs text-emerald-400 mt-1">Saldo a favor del mensajero: {formatCurrency(excedenteDomi)}</p>
              )}
            </div>
            <div className="text-right">
              <p className="text-xs text-white/40">{pendientesDomi} factura{pendientesDomi !== 1 ? 's' : ''} pendiente{pendientesDomi !== 1 ? 's' : ''}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Facturas del Mensajero */}
            <div className="space-y-3">
              <h4 className="text-sm font-bold text-white/40 uppercase tracking-widest flex items-center gap-2">
                <Package className="w-4 h-4" /> Facturas Asignadas
              </h4>
              <p className="text-xs text-white/30">Marca las facturas que el mensajero paga y pulsa "Guardar abono". Nada se registra hasta guardar.</p>
              <div className="space-y-2 max-h-[300px] overflow-y-auto pr-2">
                {estadosDomi.map(({ factura: f, abonado, restante, pagada }) => {
                  const marcada = seleccion.has(f.id);
                  const seleccionable = restante > 0;
                  return (
                    <div
                      key={f.id}
                      className={`p-4 rounded-2xl border transition-all ${marcada ? 'bg-indigo-500/15 border-indigo-500/50' : pagada ? 'bg-emerald-500/10 border-emerald-500/30' : 'bg-white/5 border-white/10'}`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            disabled={!seleccionable}
                            onClick={() => toggleSeleccion(f.id)}
                            title={seleccionable ? (marcada ? 'Quitar de la selección' : 'Marcar para abonar') : 'Factura pagada'}
                            className={`w-6 h-6 rounded-full border-2 flex items-center justify-center transition-all ${marcada ? 'bg-indigo-500 border-indigo-500' : pagada ? 'bg-emerald-500 border-emerald-500 cursor-default' : 'border-white/30 hover:border-indigo-400'}`}
                          >
                            {(marcada || pagada) && <CheckCircle className="w-4 h-4 text-white" />}
                          </button>
                          <div>
                            <p className="font-bold text-white">{f.numero}</p>
                            <p className="text-xs text-white/40">{f.cliente_nome}</p>
                          </div>
                        </div>
                        <div className="text-right">
                          <p className={`font-bold ${pagada ? 'text-emerald-400 line-through' : 'text-white'}`}>{formatCurrency(f.total)}</p>
                          {!pagada && abonado > 0 && (
                            <p className="text-xs text-amber-400">Abonado {formatCurrency(abonado)} · resta {formatCurrency(restante)}</p>
                          )}
                          <p className="text-xs text-white/40">{new Date(f.fecha).toLocaleDateString('es-CO')}</p>
                        </div>
                      </div>
                    </div>
                  );
                })}
                {estadosDomi.length === 0 && (
                  <div className="text-center py-8 text-white/20 italic">No hay facturas asignadas</div>
                )}
              </div>
            </div>

            {/* Historial de Abonos */}
            <div className="space-y-3">
              <h4 className="text-sm font-bold text-white/40 uppercase tracking-widest flex items-center gap-2">
                <History className="w-4 h-4" /> Historial de Abonos
              </h4>
              <div className="space-y-2 max-h-[200px] overflow-y-auto pr-2 mb-4">
                {abonosDomi.map(a => (
                  <div key={a.id} className="p-3 bg-white/5 rounded-xl border border-white/5">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="font-bold text-emerald-400">{formatCurrency(a.monto)}</p>
                        <p className="text-xs text-white/60">{a.nota || 'Sin concepto'}</p>
                        <p className="text-[10px] text-white/30 uppercase tracking-wider">{a.factura_ids?.length ? 'Por facturas' : 'Manual'}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-xs text-white/40">{new Date(a.fecha).toLocaleDateString('es-CO')}</p>
                        {a.comprobante && (
                          <button
                            onClick={() => a.comprobante && setShowComprobante(a.comprobante)}
                            className="text-xs text-indigo-400 hover:text-indigo-300 flex items-center gap-1"
                          >
                            <ImagePlus className="w-3 h-3" /> Ver comprobante
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
                {abonosDomi.length === 0 && (
                  <div className="text-center py-4 text-white/20 italic text-sm">No hay abonos registrados</div>
                )}
              </div>

              {/* Formulario Abono */}
              <form onSubmit={handleGuardarAbono} className="space-y-3 bg-white/5 p-4 rounded-2xl border border-white/5">
                <p className="text-xs font-bold text-white/40 uppercase">
                  {seleccion.size > 0 ? 'Abono por facturas seleccionadas' : 'Abono manual'}
                </p>
                {seleccion.size > 0 ? (
                  <div className="flex items-center justify-between bg-indigo-500/10 border border-indigo-500/30 rounded-xl p-3">
                    <span className="text-sm text-white/70">{seleccion.size} factura{seleccion.size !== 1 ? 's' : ''} marcada{seleccion.size !== 1 ? 's' : ''}</span>
                    <span className="text-lg font-bold text-white">{formatCurrency(montoSeleccionado)}</span>
                  </div>
                ) : (
                  <Input
                    label="Monto"
                    type="number"
                    min="0"
                    value={abonoData.monto}
                    onChange={e => setAbonoData({...abonoData, monto: e.target.value})}
                    placeholder="0"
                  />
                )}
                <Input
                  label="Concepto (opcional)"
                  value={abonoData.nota}
                  onChange={e => setAbonoData({...abonoData, nota: e.target.value})}
                  placeholder="Ej: Compra de filamento, transferencia..."
                />
                <div className="space-y-1">
                  <label className="text-xs font-bold text-white/40">Comprobante (opcional)</label>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleComprobante}
                    className="w-full text-sm text-white/40 file:mr-4 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-sm file:font-semibold file:bg-indigo-500/20 file:text-indigo-400 hover:file:bg-indigo-500/30"
                  />
                  {abonoData.comprobante && (
                    <div className="relative inline-block">
                      <img src={abonoData.comprobante} alt="Comprobante" className="w-20 h-20 object-cover rounded-lg mt-2" />
                      <button
                        type="button"
                        onClick={() => setAbonoData({...abonoData, comprobante: ''})}
                        className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full p-1"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
                <div className="flex gap-2">
                  {seleccion.size > 0 && (
                    <Button type="button" variant="secondary" onClick={() => setSeleccion(new Set())}>
                      Quitar selección
                    </Button>
                  )}
                  <Button type="submit" className="flex-1" disabled={procesandoImagen}>
                    <DollarSign className="w-4 h-4 mr-2" /> Guardar abono
                  </Button>
                </div>
              </form>
            </div>
          </div>
        </div>
      </Modal>

      {/* Modal Confirmar abono mayor al saldo */}
      <Modal show={!!abonoExcedido} onClose={() => setAbonoExcedido(null)} title="El abono supera lo que debe" size="md">
        <div className="space-y-4">
          <div className="flex gap-3 bg-amber-500/10 border border-amber-500/30 rounded-2xl p-4">
            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div className="text-sm text-white/80 space-y-1">
              <p>El mensajero debe <b>{formatCurrency(saldoDomi)}</b> y vas a abonar <b>{formatCurrency(abonoExcedido?.abono.monto || 0)}</b>.</p>
              <p>Quedaría un saldo a favor del mensajero de <b>{formatCurrency(abonoExcedido?.exceso || 0)}</b>.</p>
            </div>
          </div>
          <div className="flex justify-end gap-3">
            <Button variant="secondary" onClick={() => setAbonoExcedido(null)}>Corregir monto</Button>
            <Button onClick={() => abonoExcedido && guardarAbono(abonoExcedido.abono)}>Abonar de todas formas</Button>
          </div>
        </div>
      </Modal>

      {/* Modal Borrar mensajero */}
      <Modal show={!!borrarDomi} onClose={() => setBorrarDomi(null)} title={borrarDomi?.motivo ? 'No se puede borrar' : 'Borrar mensajero'} size="md">
        <div className="space-y-4">
          {borrarDomi?.motivo ? (
            <>
              <div className="flex gap-3 bg-amber-500/10 border border-amber-500/30 rounded-2xl p-4">
                <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                <p className="text-sm text-white/80"><b>{borrarDomi.domi.nome}</b> {borrarDomi.motivo}.</p>
              </div>
              <p className="text-sm text-white/50">Primero deja sus cuentas y pedidos al día en la pestaña Saldos.</p>
              <div className="flex justify-end">
                <Button variant="secondary" onClick={() => setBorrarDomi(null)}>Entendido</Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-white/80">¿Borrar a <b className="text-white">{borrarDomi?.domi.nome}</b>? No tiene dinero ni pedidos pendientes.</p>
              <p className="text-sm text-white/50">Dejará de aparecer para despachar. Sus facturas y abonos se conservan y puedes reactivarlo después.</p>
              <div className="flex justify-end gap-3">
                <Button variant="secondary" onClick={() => setBorrarDomi(null)}>Cancelar</Button>
                <Button variant="danger" onClick={handleBorrarDomi}>
                  <Trash2 className="w-4 h-4 mr-2" /> Borrar
                </Button>
              </div>
            </>
          )}
        </div>
      </Modal>

      {/* Modal Confirmar limpieza de domicilios no despachados */}
      <Modal show={showLimpiar} onClose={() => setShowLimpiar(false)} title="Limpiar no despachados" size="md">
        <div className="space-y-4">
          <p className="text-white/80">
            Se quitarán <b className="text-white">{pendientesDespacho.length} domicilio{pendientesDespacho.length !== 1 ? 's' : ''}</b> de la lista de despacho.
          </p>
          <p className="text-sm text-white/50">
            Las facturas no se anulan ni se eliminan: siguen activas en Facturas y Reportes, y el inventario no cambia. Solo dejan de aparecer como domicilios pendientes.
          </p>
          <div className="flex justify-end gap-3">
            <Button variant="secondary" onClick={() => setShowLimpiar(false)}>Cancelar</Button>
            <Button variant="danger" onClick={handleLimpiarPendientes}>
              <Eraser className="w-4 h-4 mr-2" /> Quitar {pendientesDespacho.length}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Modal Ver Comprobante */}
      <Modal show={!!showComprobante} onClose={() => setShowComprobante(null)} title="Comprobante de Pago" size="lg">
        <div className="flex justify-center">
          <img src={showComprobante || ''} alt="Comprobante" className="max-w-full max-h-[500px] rounded-lg" />
        </div>
      </Modal>
    </div>
  );
}
