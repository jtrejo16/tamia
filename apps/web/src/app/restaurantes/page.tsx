import { PLANS, TRIAL_DAYS } from "@empleado/shared/plans";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import {
  Alert,
  AforoMeter,
  AppFrame,
  CallCard,
  Column,
  Cross,
  Faq,
  LandingFooter,
  LandingHeader,
  MenuLine,
  Slots,
  Tick,
  ZonesTable,
} from "@/components/restaurant-landing-parts";
import { LiveChat, type ScriptLine } from "@/components/live-chat";
import { Icon, OrbitArt } from "@/components/visuals";
import { getValidSession } from "@/lib/session";

export const dynamic = "force-dynamic";

const TITLE = "Jovia para restaurantes · Pedidos y reservaciones por WhatsApp, las 24 horas";
const DESCRIPTION =
  "Jovia contesta por WhatsApp a los clientes de tu taquería, pizzería o restaurante: les dice el menú y los precios, toma pedidos para recoger o a domicilio y reserva mesas. Tú los ves en un tablero. Pruébalo 14 días gratis.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  robots: { index: true, follow: true },
  openGraph: { title: TITLE, description: DESCRIPTION, type: "website", locale: "es_MX", siteName: "Jovia" },
  metadataBase: new URL(process.env.PUBLIC_BASE_URL?.trim() || "https://www.jovia.mx"),
  alternates: { canonical: "/restaurantes" },
};

const basic = PLANS.esencial;

const HERO_SCRIPT: ScriptLine[] = [
  { who: "in", text: "Hola, quiero 3 de pastor y una horchata grande, para recoger" },
  { who: "out", text: <>Te confirmo: <b>3 tacos al pastor</b> ($66) y <b>1 horchata grande</b> ($37). Total <b>$103</b>, pagas al recoger. ¿Tu nombre?</> },
  { who: "in", text: "Laura" },
  { who: "out", text: "Gracias, Laura. Estará listo en unos 20 minutos. ¿Lo confirmo así?" },
  { who: "in", text: "Sí" },
  { who: "out", text: <>¡Listo! Tu <b>pedido #12</b> quedó. Te aviso cuando esté para recoger.</> },
];

const BTN_LIGHT =
  "inline-flex min-h-12 items-center justify-center rounded-full bg-white px-7 py-3 text-base font-semibold text-night transition duration-150 ease-out hover:-translate-y-px hover:bg-emerald-50 active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-night";
const BTN_GLASS =
  "glass inline-flex min-h-12 items-center justify-center rounded-full px-7 py-3 text-base font-semibold text-white transition duration-150 ease-out hover:bg-white/15 active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-white";
const PRIMARY = BTN_LIGHT;

/** Portada para restaurantes (www.jovia.mx/restaurantes). Con sesion va directo al panel. */
export default async function RestaurantsLanding() {
  if (await getValidSession()) redirect("/bandeja");

  const signup = (giro: string) => `/registro?giro=${giro}`;

  return (
    <div className="rl min-h-full bg-paper pb-20 text-ink md:pb-0">
      <LandingHeader
        dark
        homeHref="/"
        badge="Restaurantes"
        login="/login"
        signup={signup("restaurante")}
        nav={[["#que-hace", "Qué hace"], ["#en-vivo", "Cómo se ve"], ["#giros", "Tu giro"], ["#precio", "Precio"], ["#preguntas", "Preguntas"]]}
      />

      <main>
        {/* ------------------------------------------------------------ héroe */}
        <section className="aurora -mt-16 pt-16">
          <i className="aurora-c" />
          <div className="aurora-grid" />
          <div className="mx-auto max-w-6xl px-5 pb-6 pt-14 text-center sm:px-6 lg:pt-20">
            <p className="rl-rise glass inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-medium text-white/90" style={{ "--i": 0 } as React.CSSProperties}>
              <Icon name="utensils" className="h-4 w-4 text-amber-300" /> Para taquerías, pizzerías y restaurantes
            </p>
            <h1 className="display rl-rise mx-auto mt-7 max-w-5xl text-[2.7rem] sm:text-7xl lg:text-[5.75rem]" style={{ "--i": 1 } as React.CSSProperties}>
              Que ningún pedido se pierda <span className="text-amber-300">en la hora pico.</span>
            </h1>
            <p className="rl-rise mx-auto mt-6 max-w-2xl text-lg leading-relaxed text-white/75 sm:text-xl" style={{ "--i": 2 } as React.CSSProperties}>
              Jovia contesta tu WhatsApp, dice el menú y los precios, <strong className="font-semibold text-white">toma pedidos</strong> para recoger o a domicilio y <strong className="font-semibold text-white">reserva mesas</strong>. Tú lo ves en un tablero; tu equipo solo cocina.
            </p>
            <div className="rl-rise mt-9 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center" style={{ "--i": 3 } as React.CSSProperties}>
              <a href={signup("restaurante")} className={BTN_LIGHT}>
                Prueba {TRIAL_DAYS} días gratis
              </a>
              <a href="#en-vivo" className={BTN_GLASS}>
                Ver el tablero
              </a>
            </div>
            <p className="rl-rise mt-5 text-sm text-white/65" style={{ "--i": 4 } as React.CSSProperties}>
              Sin tarjeta para empezar · ya trae un menú de ejemplo · cancelas cuando quieras
            </p>
          </div>

          <div className="relative mx-auto mt-10 max-w-6xl overflow-hidden px-5 pb-20 sm:px-6 lg:pb-28" aria-label="Ejemplo de un pedido por WhatsApp con Jovia">
            <OrbitArt />
            <div className="relative mx-auto w-full max-w-[330px]">
              <div className="float-slow">
                <LiveChat initials="DP" name="Taquería Don Pepe" script={HERO_SCRIPT} />
              </div>
              <div className="glass rl-pop mt-5 rounded-2xl p-4 text-[13px] text-white lg:absolute lg:-left-72 lg:top-24 lg:mt-0 lg:w-60" style={{ "--d": "2.2s" } as React.CSSProperties}>
                <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-amber-300">
                  <span className="rl-pulse h-2 w-2 rounded-full bg-amber-400" aria-hidden /> Pedido nuevo
                </p>
                <p className="mt-1.5 font-semibold">#12 · Laura · Recoger</p>
                <p className="text-white/75">3 × Taco al pastor, 1 × Horchata grande · $103</p>
              </div>
              <div className="glass rl-pop mt-3 rounded-2xl p-4 text-[13px] text-white lg:absolute lg:-right-72 lg:bottom-28 lg:mt-0 lg:w-60" style={{ "--d": "2.8s" } as React.CSSProperties}>
                <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-emerald-300">
                  <Icon name="bell" className="h-4 w-4" /> Aviso al cliente
                </p>
                <p className="mt-1.5 text-white/90">«Tu pedido #12 ya está listo para recoger.»</p>
              </div>
            </div>
          </div>
        </section>

        {/* ------------------------------------------------------------ problema */}
        <section className="aurora">
          <i className="aurora-c" />
          <div className="aurora-grid" />
          <div className="mx-auto grid max-w-6xl gap-10 px-5 py-20 sm:px-6 lg:min-h-[70svh] lg:grid-cols-[0.8fr_1.2fr] lg:items-center lg:gap-16">
            <div>
              <h2 className="mt-3 display text-4xl sm:text-6xl">
                El teléfono suena y el WhatsApp se llena
              </h2>
            </div>
            <ol className="divide-y divide-white/15">
              {[
                ["Mensajes que nadie alcanza a contestar", "Mientras se cocina no se puede escribir. El cliente que no recibe respuesta pide en otro lado."],
                ["Pedidos mal anotados", "Un «sin cebolla» que se pierde, una dirección incompleta o un total mal sumado terminan en un pedido equivocado."],
                ["Siempre las mismas preguntas", "¿Qué tienen?, ¿cuánto cuesta?, ¿hasta qué hora abren?, ¿mandan a mi colonia? Cada una le quita tiempo a tu equipo."],
              ].map(([t, d]) => (
                <li key={t} className="py-6 first:pt-0 last:pb-0">
                  <h3 className="display text-xl sm:text-2xl">{t}</h3>
                  <p className="mt-1.5 max-w-xl leading-relaxed text-teal-50/80">{d}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ------------------------------------------------------------ qué hace */}
        <section id="que-hace" className="mx-auto max-w-6xl scroll-mt-16 px-5 py-20 sm:px-6 lg:py-24">
          <div className="max-w-2xl">
            <h2 className="mt-3 display text-4xl sm:text-6xl">
              Atiende al cliente de principio a fin; a ti solo te avisa lo importante
            </h2>
          </div>

          <div className="mt-12 grid gap-5 lg:grid-cols-6">
            {/* menu */}
            <article className="group rounded-3xl bg-white p-6 ring-1 ring-ink/10 lg:col-span-3">
              <h3 className="display text-2xl">Contesta con tu menú real</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-ink/70">
                Platillos, precios, ingredientes y extras salen de tu menú. Lo que se acabó lo marcas como agotado en un clic y deja de ofrecerlo. No inventa platillos ni promociones.
              </p>
              <div className="mt-5 divide-y divide-ink/10 rounded-xl bg-paper px-4 ring-1 ring-ink/10">
                <MenuLine name="Taco al pastor" note="Tortilla de maíz o harina · con piña" price="$22" />
                <MenuLine name="Gringa de pastor" note="Harina, queso, carne" price="$55" />
                <MenuLine name="Taco de suadero" note="Maíz" price="$26" soldOut />
              </div>
            </article>

            {/* pedidos */}
            <article className="rounded-3xl bg-white p-6 ring-1 ring-ink/10 lg:col-span-3">
              <h3 className="display text-2xl">Toma pedidos para recoger</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-ink/70">
                Entiende «tres de pastor sin cebolla», pregunta lo que falta (tamaño, tortilla…), repite el pedido con el total y lo crea solo cuando el cliente confirma. El total lo calcula el sistema, no la IA.
              </p>
              <div className="mt-5 space-y-2 rounded-xl bg-paper p-4 text-[13px] ring-1 ring-ink/10">
                <div className="flex justify-between"><span>3 × Taco al pastor <span className="text-ink/50">(harina, sin cebolla)</span></span><span className="tabular-nums">$66</span></div>
                <div className="flex justify-between"><span>1 × Agua de horchata grande</span><span className="tabular-nums">$37</span></div>
                <div className="flex justify-between border-t border-ink/15 pt-2 font-semibold"><span>Total · pagas al recoger</span><span className="tabular-nums">$103</span></div>
              </div>
            </article>

            {/* domicilio */}
            <article className="rounded-3xl bg-white p-6 ring-1 ring-ink/10 lg:col-span-2">
              <h3 className="display text-2xl">Domicilio por zonas</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-ink/70">
                Tú defines las colonias que cubres y el envío de cada una, con pedido mínimo y envío gratis desde cierto monto. Si el cliente es de otra zona, se lo dice y le ofrece pasar a recoger.
              </p>
              <div className="mt-5">
                <ZonesTable rows={[["Centro", "$30", "$100"], ["Jardines", "$40", "$120"], ["Las Palmas", "$50", "$150"]]} />
              </div>
            </article>

            {/* reservaciones */}
            <article className="rounded-3xl bg-white p-6 ring-1 ring-ink/10 lg:col-span-2">
              <h3 className="display text-2xl">Reserva mesas por aforo</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-ink/70">
                Tú dices cuántas personas caben a la vez y cuánto dura una mesa. Solo ofrece horas con lugar real y respeta tu horario.
              </p>
              <div className="mt-5 space-y-4">
                <Slots slots={[["14:00", true], ["14:30", true], ["15:00", false], ["15:30", false], ["16:00", true]]} />
                <AforoMeter label="Hoy, 15:00" used={36} capacity={40} />
              </div>
            </article>

            {/* escalacion */}
            <article className="rounded-3xl bg-white p-6 ring-1 ring-ink/10 lg:col-span-2">
              <h3 className="display text-2xl">Sabe cuándo pasarte al cliente</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-ink/70">
                Alergias, quejas, reembolsos, eventos o pedidos muy grandes: no improvisa, te avisa y te deja un resumen. Puedes empezar en modo «copiloto» y aprobar cada respuesta.
              </p>
              <div className="mt-5">
                <Alert title="Un cliente pregunta por alergia a cacahuate" text="Pasó la conversación a tu equipo y dejó el resumen del pedido." />
              </div>
            </article>

            {/* telefono */}
            <article className="grid gap-6 rounded-3xl bg-deep p-6 text-white sm:grid-cols-2 sm:items-center lg:col-span-6 lg:p-8">
              <div>
                <span className="rounded-full bg-amber-300 px-2.5 py-0.5 text-xs font-semibold text-amber-950">Complemento</span>
                <h3 className="mt-3 display text-2xl sm:text-3xl">También contesta el teléfono</h3>
                <p className="mt-2 leading-relaxed text-teal-50/80">
                  Una voz con acento mexicano atiende llamadas, dice el menú y puede tomar pedidos y reservaciones, con la misma confirmación que por WhatsApp. Se contrata aparte; pregúntanos.
                </p>
              </div>
              <CallCard />
            </article>
          </div>
        </section>

        {/* ------------------------------------------------------------ cómo se ve */}
        <section id="en-vivo" className="scroll-mt-16 bg-paper-2">
          <div className="mx-auto max-w-6xl px-5 py-20 sm:px-6 lg:py-24">
            <div className="grid gap-6 lg:grid-cols-[1fr_1fr] lg:items-end">
              <div>
                <h2 className="mt-3 display text-4xl sm:text-6xl">
                  Tus pedidos y reservaciones, en un tablero que se actualiza solo
                </h2>
              </div>
              <p className="leading-relaxed text-ink/70">
                Cada pedido llega con su cliente, lo que pidió, las notas de cada platillo y el total. Avanzas su estado con un botón y al cliente le llega el aviso. Si prefieres, también te llega un correo por cada pedido nuevo. Los nombres, pedidos y precios de esta página son de ejemplo.
              </p>
            </div>

            <AppFrame title="jovia.mx · Pedidos" className="mt-10">
              <div className="grid gap-4 p-4 lg:grid-cols-[1fr_17rem]">
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <Column title="Nuevos" tone="bg-amber-50 ring-1 ring-amber-200" count={2} pulse cards={[
                    { who: "#12 · Laura", what: "3 × Taco al pastor, 1 × Horchata", meta: "Sin cebolla · $103", tag: "Recoger" },
                    { who: "#13 · Carlos", what: "1 × Alambre de res", meta: "col. Centro · $140", tag: "Domicilio" },
                  ]} />
                  <Column title="Preparando" tone="bg-sky-50 ring-1 ring-sky-200" count={1} cards={[
                    { who: "#11 · Ana", what: "5 × Taco de suadero", meta: "$130", tag: "Recoger" },
                  ]} />
                  <Column title="Listos" tone="bg-emerald-50 ring-1 ring-emerald-200" count={1} cards={[
                    { who: "#10 · Luis", what: "2 × Gringa de pastor", meta: "$110", tag: "Recoger" },
                  ]} />
                  <Column title="En camino" tone="bg-orange-50 ring-1 ring-orange-200" count={1} cards={[
                    { who: "#9 · Marta", what: "1 × Orden de pastor", meta: "col. Jardines · $210", tag: "Domicilio" },
                  ]} />
                </div>
                <aside className="rounded-xl bg-paper p-4 ring-1 ring-ink/10">
                  <p className="text-xs font-semibold uppercase tracking-wide text-ink/55">Agenda del día</p>
                  <p className="mt-2 font-display text-3xl font-semibold tabular-nums">8 <span className="text-base font-normal text-ink/70">reservaciones</span></p>
                  <p className="text-sm text-ink/70">31 comensales</p>
                  <div className="mt-5 space-y-4">
                    <AforoMeter label="14:00" used={18} capacity={40} />
                    <AforoMeter label="15:00" used={36} capacity={40} />
                    <AforoMeter label="21:00" used={12} capacity={40} />
                  </div>
                </aside>
              </div>
            </AppFrame>

            <div className="mx-auto mt-8 grid gap-4 sm:grid-cols-3">
              {[
                ["Avisos al cliente", "Cuando su pedido está listo o va en camino, o si cancelas algo, le llega el mensaje."],
                ["Pausa en un clic", "Si estás saturado, pausas los pedidos y el asistente avisa. También respeta tu horario."],
                ["Primeros pasos", "Una lista con tu avance te dice qué falta: menú, horario, WhatsApp y avisos."],
              ].map(([t, d]) => (
                <div key={t} className="border-t-2 border-ink pt-3">
                  <p className="font-semibold">{t}</p>
                  <p className="mt-1 text-sm leading-relaxed text-ink/70">{d}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ------------------------------------------------------------ giros */}
        <section id="giros" className="mx-auto max-w-6xl scroll-mt-16 px-5 py-20 sm:px-6 lg:py-24">
          <div className="max-w-2xl">
            <h2 className="mt-3 display text-4xl sm:text-6xl">
              Arranca con un menú de ejemplo y cámbialo por el tuyo
            </h2>
            <p className="mt-4 leading-relaxed text-ink/70">
              Al registrarte tu negocio ya trae un menú con modificadores (tortilla, tamaño, extras…). Solo cambias platillos y precios, o importas el tuyo desde una hoja de Excel.
            </p>
          </div>
          <div className="mt-12 grid gap-5 md:grid-cols-3">
            {[
              ["taqueria", "Taquerías", "Tacos por pieza con tortilla y extras, órdenes, especialidades y bebidas con tamaño.", [["Taco al pastor", "$22"], ["Alambre de res", "$110"], ["Agua de horchata", "$28"]]],
              ["pizzeria", "Pizzerías", "Pizzas con tamaño obligatorio, orilla y extras, complementos, bebidas y postres.", [["Pizza pepperoni grande", "$210"], ["Orilla de queso", "+$30"], ["Refresco 2 L", "$45"]]],
              ["restaurante", "Restaurantes, fondas y cafeterías", "Entradas, platos fuertes con guarnición, bebidas y postres.", [["Enchiladas suizas", "$135"], ["Sopa del día", "$60"], ["Café americano", "$38"]]],
            ].map(([id, name, text, items]) => (
              <div key={id as string} className="group flex flex-col rounded-3xl bg-white p-6 ring-1 ring-ink/10">
                <h3 className="display text-2xl">{name as string}</h3>
                <p className="mt-2 text-[15px] leading-relaxed text-ink/70">{text as string}</p>
                <dl className="mt-5 flex-1 divide-y divide-dashed divide-ink/20 text-[14px]">
                  {(items as string[][]).map(([n, p]) => (
                    <div key={n} className="flex justify-between py-2">
                      <dt>{n}</dt>
                      <dd className="font-semibold tabular-nums">{p}</dd>
                    </div>
                  ))}
                </dl>
                <a href={signup(id as string)} className="mt-6 inline-flex min-h-12 items-center justify-center rounded-xl px-5 py-3 text-base font-semibold text-teal-800 ring-1 ring-teal-700/40 transition duration-150 ease-out hover:bg-teal-50 active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2">
                  Probar como {(name as string).split(",")[0]!.replace(/s$/, "").toLowerCase()}
                </a>
              </div>
            ))}
          </div>
        </section>

        {/* ------------------------------------------------------------ cómo empezar */}
        <section className="border-y border-ink/10 bg-paper-2">
          <div className="mx-auto max-w-6xl px-5 py-20 sm:px-6 lg:py-24">
            <div className="max-w-2xl">
              <h2 className="mt-3 display text-4xl sm:text-6xl">
                Del registro a tus primeros pedidos, en tres pasos
              </h2>
            </div>
            <ol className="mt-12 grid gap-10 md:grid-cols-3 md:gap-8">
              {[
                ["1", "Crea tu cuenta", `Elige tu giro y registra tu negocio en un minuto. Tienes ${TRIAL_DAYS} días de prueba sin tarjeta. Revisamos cada cuenta nueva y la activamos, normalmente el mismo día hábil.`],
                ["2", "Ajusta tu menú", "Cambia el menú de ejemplo por el tuyo (o importa una hoja de Excel), define tu horario, tus zonas de entrega y si quieres reservaciones."],
                ["3", "Conecta tu WhatsApp", "Conectas el número de WhatsApp Business de tu negocio. Empieza en «copiloto» (tú apruebas) y pasa a automático cuando confíes."],
              ].map(([n, t, d]) => (
                <li key={n} className="border-t-2 border-ink pt-5">
                  <span className="font-display text-3xl font-semibold leading-none text-teal-700 sm:text-4xl">{n}</span>
                  <h3 className="mt-4 text-xl font-semibold">{t}</h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-ink/70">{d}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ------------------------------------------------------------ honestidad */}
        <section className="mx-auto max-w-6xl px-5 py-20 sm:px-6 lg:py-24">
          <div className="grid items-start gap-12 lg:grid-cols-[0.85fr_1.15fr]">
            <div>
              <h2 className="mt-3 display text-4xl sm:text-6xl">Lo que Jovia es, y lo que todavía no es</h2>
              <p className="mt-5 leading-relaxed text-ink/70">
                Jovia es tu recepción por WhatsApp: toma el pedido y la reservación y se los pasa a tu equipo. No sustituye a tu cocina ni a tu caja.
              </p>
            </div>
            <div className="grid gap-5 sm:grid-cols-2">
              <div className="rounded-3xl bg-white p-6 ring-1 ring-ink/10">
                <p className="font-semibold">Sí hace</p>
                <ul className="mt-4 space-y-3 text-[15px] text-ink/80">
                  {["Contesta con tu menú y tus precios", "Toma pedidos y reservaciones con confirmación", "Avisa al cliente cuando su pedido está listo", "Te pasa lo que no debe decidir una IA"].map((t) => (
                    <li key={t} className="flex gap-2.5"><Tick /> {t}</li>
                  ))}
                </ul>
              </div>
              <div className="rounded-3xl bg-white p-6 ring-1 ring-ink/10">
                <p className="font-semibold">Todavía no hace</p>
                <ul className="mt-4 space-y-3 text-[15px] text-ink/80">
                  {[
                    "Cobrar en línea: el pago es al recoger o al recibir",
                    "Llevar tu caja, inventario ni facturas: no es punto de venta",
                    "Rastrear al repartidor: marcas «en camino» y avisa, sin mapa",
                    "Calcular distancias: las zonas son por colonia",
                    "Asignar mesas: reserva por aforo, sin plano del salón",
                  ].map((t) => (
                    <li key={t} className="flex gap-2.5"><Cross /> {t}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* ------------------------------------------------------------ precio */}
        <section id="precio" className="scroll-mt-16 bg-paper-2">
          <div className="mx-auto grid max-w-6xl gap-10 px-5 py-20 sm:px-6 lg:grid-cols-[1fr_1fr] lg:items-center lg:py-24">
            <div>
              <h2 className="mt-3 display text-4xl sm:text-6xl">
                Desde <span className="text-teal-700">${basic.priceMxn.toLocaleString("es-MX")}</span> pesos al mes
              </h2>
              <p className="mt-4 max-w-md leading-relaxed text-ink/70">
                {TRIAL_DAYS} días de prueba sin tarjeta y sin plazo forzoso. Hay planes con mejor redacción de la IA y soporte prioritario; los ves al crear tu cuenta. Precios en pesos mexicanos al mes, IVA incluido.
              </p>
              <a href={signup("restaurante")} className={`${PRIMARY} mt-8`}>
                Probar {TRIAL_DAYS} días gratis
              </a>
            </div>
            <div className="rounded-3xl bg-white p-6 text-sm leading-relaxed text-ink/70 ring-1 ring-ink/10 sm:p-8">
              <p className="text-base font-semibold text-ink">Lo que se paga aparte, con transparencia</p>
              <ul className="mt-3 space-y-3">
                <li><b className="text-ink">Mensajes de WhatsApp:</b> Meta cobra directamente a tu cuenta algunos mensajes. Las primeras 1,000 respuestas al mes por número son gratis; después, centavos por mensaje. Necesitas un método de pago en tu cuenta de Meta.</li>
                <li><b className="text-ink">Llamadas con IA:</b> se contratan como complemento, por minutos.</li>
              </ul>
            </div>
          </div>
        </section>

        {/* ------------------------------------------------------------ preguntas */}
        <section id="preguntas" className="mx-auto max-w-3xl scroll-mt-16 px-5 py-20 sm:px-6 lg:py-24">
          <div className="text-center">
            <h2 className="mt-3 display text-4xl sm:text-6xl">Lo que casi todos los restaurantes preguntan</h2>
          </div>
          <div className="mt-10">
            <Faq items={FAQ} />
          </div>
        </section>

        <section className="aurora">
          <i className="aurora-c" />
          <div className="aurora-grid" />
          <div className="mx-auto max-w-4xl px-5 py-24 text-center sm:px-6 lg:py-32">
            <h2 className="display text-5xl sm:text-7xl">Que tu equipo cocine y Jovia conteste</h2>
            <p className="mx-auto mt-5 max-w-xl text-lg text-teal-50/80">Crea tu cuenta en un minuto y prueba Jovia {TRIAL_DAYS} días, sin dar tarjeta.</p>
            <a href={signup("restaurante")} className={`${BTN_LIGHT} mt-9`}>
              Crear mi cuenta gratis
            </a>
          </div>
        </section>
      </main>

      <LandingFooter
        links={[["/", "Jovia para otros negocios"], ["/privacidad", "Aviso de privacidad"], ["/terminos", "Condiciones del servicio"], ["/login", "Iniciar sesión"]]}
      />

      {/* Barra de accion en celular */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-ink/10 bg-paper/95 p-3 backdrop-blur md:hidden">
        <a href={signup("restaurante")} className={`${PRIMARY} w-full`}>
          Prueba {TRIAL_DAYS} días gratis
        </a>
      </div>
    </div>
  );
}

const FAQ: Array<[string, string]> = [
  ["¿Puede equivocarse en el pedido?", "Está hecha para no adivinar: los platillos, modificadores y precios salen de tu menú, el total lo calcula el sistema y el pedido solo se crea cuando el cliente confirma el resumen. Aun así puedes empezar en modo «copiloto» y aprobar cada respuesta."],
  ["¿Qué pasa si se acaba un platillo?", "Lo marcas como agotado con un interruptor y el asistente deja de ofrecerlo y le dice al cliente que hoy no hay. Lo mismo con una opción, como una tortilla o un extra."],
  ["¿Y si el cliente tiene una alergia?", "No recomienda nada que el menú no diga. Ante una alergia, intolerancia o dieta especial, te avisa y pasa la conversación a una persona de tu equipo."],
  ["¿Toma pagos?", "No cobra en línea. El cliente paga al recoger o al recibir, con las formas de pago que tú actives (efectivo, tarjeta, transferencia). Si aceptas transferencia, el asistente le da tus datos para transferir."],
  ["¿Cómo sé que entró un pedido?", "Aparece al instante en el tablero de Pedidos (con un sonido opcional) y, si quieres, te llega un correo por cada pedido nuevo. Cuando lo marcas listo o en camino, al cliente le llega el aviso."],
  ["¿Puedo pausar los pedidos si estamos saturados?", "Sí, con un interruptor. Mientras está pausado, el asistente le avisa al cliente y no toma pedidos nuevos. También respeta tu horario: fuera de él no toma pedidos."],
  ["¿Cómo funcionan las zonas de entrega?", "Das de alta las colonias que cubres, cada una con su costo de envío (y, si quieres, un pedido mínimo). Si la colonia del cliente no está, el asistente se lo dice y le ofrece pasar a recoger."],
  ["¿Necesito cambiar mi número de WhatsApp?", "No. Conectas el número de WhatsApp Business de tu negocio a tu cuenta de Meta. Si necesitas ayuda, te acompañamos en la conexión."],
  ["¿Mis clientes sabrán que hablan con una IA?", "Sí. Se presenta como asistente virtual en su primer mensaje. Nunca finge ser una persona."],
  ["¿Puedo cancelar cuando quiera?", "Sí, sin plazo forzoso. Si cancelas, conservas el acceso hasta el final del periodo que ya pagaste."],
];
