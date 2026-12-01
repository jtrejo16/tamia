import { PLANS, PLAN_IDS, TRIAL_DAYS } from "@empleado/shared/plans";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Alert, CallCard, Faq, GHOST, LandingFooter, LandingHeader, Msg, PhoneShell, PRIMARY, Slots, Tick } from "@/components/restaurant-landing-parts";
import { getValidSession } from "@/lib/session";

export const dynamic = "force-dynamic";

const TITLE = "Jovia · Tu recepcionista con IA para cualquier negocio con citas";
const DESCRIPTION =
  "Jovia contesta a tus clientes por WhatsApp, agenda sus citas y les manda recordatorios, las 24 horas. Para cualquier negocio que trabaje con citas o reservas: clínicas, estéticas, veterinarias, gimnasios, talleres, despachos y más. Pruébalo 14 días gratis.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  robots: { index: true, follow: true },
  openGraph: { title: TITLE, description: DESCRIPTION, type: "website", locale: "es_MX", siteName: "Jovia" },
  metadataBase: new URL(process.env.PUBLIC_BASE_URL?.trim() || "https://www.jovia.mx"),
  alternates: { canonical: "/" },
};

const H2 = "font-display text-3xl font-semibold leading-tight tracking-tight sm:text-5xl";
const CARD = "rounded-3xl bg-white p-6 ring-1 ring-ink/10";
const rise = (i: number) => ({ "--i": i }) as React.CSSProperties;

/**
 * Inicio publico (www.jovia.mx). Con sesion va directo al panel. Sin sesion se ve la portada: el login y el registro estan a un clic.
 */
export default async function Landing() {
  if (await getValidSession()) redirect("/bandeja");

  // La portada, la cuenta y el panel viven en el mismo dominio: rutas relativas.
  const signup = "/registro";
  const login = "/login";

  return (
    <div className="rl min-h-full bg-paper text-ink">
      <LandingHeader
        homeHref="#inicio"
        login={login}
        signup={signup}
        nav={[["#giros", "Para tu negocio"], ["/restaurantes", "Restaurantes"], ["#como-funciona", "Cómo funciona"], ["#precios", "Precios"], ["#preguntas", "Preguntas"]]}
      />

      <main id="inicio">
        {/* ------------------------------------------------------------ héroe */}
        <section className="mx-auto grid max-w-6xl items-center gap-14 px-5 pb-20 pt-12 sm:px-6 md:pt-16 lg:min-h-[calc(100svh-4rem)] lg:grid-cols-[1.1fr_0.9fr] lg:gap-10 lg:py-10">
          <div>
            <p className="rl-rise inline-flex items-center gap-2 text-sm font-semibold text-ink/70" style={rise(0)}>
              <span className="h-px w-8 bg-chili" /> Para cualquier negocio que trabaje con citas o reservas
            </p>
            <h1 className="rl-rise mt-5 font-display text-[2.6rem] font-semibold leading-[1.04] tracking-tight sm:text-6xl lg:text-[4.25rem]" style={rise(1)}>
              Tu recepcionista con inteligencia artificial, <span className="text-teal-700">siempre disponible</span>
            </h1>
            <p className="rl-rise mt-6 max-w-xl text-lg leading-relaxed text-ink/70" style={rise(2)}>
              Jovia contesta a tus clientes por WhatsApp, resuelve sus dudas, <strong className="font-semibold text-ink">agenda sus citas</strong> y les manda recordatorios. Tú atiendes a quien tienes enfrente; ella atiende al resto.
            </p>
            <div className="rl-rise mt-9 flex flex-col gap-3 sm:flex-row sm:items-center" style={rise(3)}>
              <a href={signup} className={PRIMARY}>
                Prueba {TRIAL_DAYS} días gratis
              </a>
              <a href="#como-funciona" className={GHOST}>
                Ver cómo funciona
              </a>
            </div>
            <p className="rl-rise mt-5 text-sm text-ink/70" style={rise(4)}>
              Sin tarjeta para empezar · se configura en minutos · cancelas cuando quieras
            </p>
          </div>

          <div className="rl-rise relative pb-4" style={rise(3)} aria-label="Ejemplo de una conversación de WhatsApp con Jovia">
            <div className="absolute inset-x-4 inset-y-10 -z-10 rounded-[3rem] bg-teal-700/10 blur-3xl" />
            <PhoneShell initials="EL" name="Estética Luna">
              <Msg who="in">Hola, quiero cita para corte y peinado mañana por la tarde</Msg>
              <Msg who="out">
                ¡Hola! Soy la asistente virtual de Estética Luna. Mañana tengo libre a las <b>4:00</b>, <b>4:45</b> o <b>5:30 pm</b> con Karla. ¿Cuál te acomoda?
              </Msg>
              <Msg who="in">A las 4:45</Msg>
              <Msg who="out">Perfecto. ¿Me das tu nombre completo para apartarla?</Msg>
              <Msg who="in">Laura Méndez</Msg>
              <Msg who="out">
                Listo, Laura: tu <b>corte y peinado</b> quedó mañana a las <b>4:45 pm</b> con Karla. Te mando un recordatorio antes.
              </Msg>
            </PhoneShell>
            <div className="rl-pop mx-auto mt-4 max-w-[330px] rounded-xl bg-white p-3.5 text-[13px] shadow-[0_20px_40px_-20px_rgb(27_26_23/0.45)] ring-1 ring-ink/10" style={{ "--d": "1.6s" } as React.CSSProperties}>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-chili">
                  <span className="rl-pulse h-2 w-2 rounded-full bg-chili" aria-hidden /> Cita nueva
                </span>
                <span className="text-xs text-ink/70">ahora</span>
              </div>
              <p className="mt-1.5 font-semibold">Laura Méndez · mañana 4:45 pm</p>
              <p className="text-ink/75">Corte y peinado con Karla</p>
            </div>
          </div>
        </section>

        {/* ------------------------------------------------------------ problema */}
        <section className="bg-deep text-white">
          <div className="mx-auto grid max-w-6xl gap-10 px-5 py-20 sm:px-6 lg:min-h-[70svh] lg:grid-cols-[0.8fr_1.2fr] lg:items-center lg:gap-16">
            <h2 className={H2}>Un mensaje sin respuesta es un cliente que se va con la competencia</h2>
            <ul className="divide-y divide-white/15">
              {[
                ["Escriben cuando tú no puedes", "En la noche, en domingo o con las manos ocupadas. Quien pregunta por una cita casi siempre le escribe a más de un negocio."],
                ["Siempre las mismas preguntas", "Precios, horarios, ubicación, formas de pago. Tú o tu equipo las contestan decenas de veces a la semana."],
                ["Citas que se pierden", "Sin recordatorio, la gente olvida su cita. Cada hueco vacío en la agenda es ingreso que no regresa."],
              ].map(([t, d]) => (
                <li key={t} className="py-6 first:pt-0 last:pb-0">
                  <h3 className="font-display text-xl font-semibold sm:text-2xl">{t}</h3>
                  <p className="mt-1.5 max-w-xl leading-relaxed text-teal-50/80">{d}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* ------------------------------------------------------------ giros */}
        <section id="giros" className="mx-auto max-w-6xl scroll-mt-16 px-5 py-20 sm:px-6 lg:py-24">
          <div className="grid gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
            <div>
              <h2 className={H2}>Si trabajas con citas o reservas, Jovia se adapta a tu negocio</h2>
              <p className="mt-5 max-w-md leading-relaxed text-ink/70">
                Al registrarte eliges tu giro y ella ya sabe qué datos pedir y qué casos pasar a tu equipo. Tú le cargas tus servicios, precios y horarios. ¿Tu giro no está? Elige «Otro tipo de negocio»: funciona igual de bien.
              </p>
              <div className="mt-8 rounded-3xl bg-teal-700/10 p-6 ring-1 ring-teal-700/20">
                <p className="leading-relaxed text-ink/85">
                  <b>¿Tienes una taquería, pizzería o restaurante?</b> Jovia también toma pedidos para recoger o a domicilio y reserva mesas.
                </p>
                <a href="/restaurantes" className={`${PRIMARY} mt-4`}>
                  Ver Jovia para restaurantes
                </a>
              </div>
            </div>
            <dl className="divide-y divide-ink/15 border-y border-ink/15">
              {INDUSTRIES.map(([name, example]) => (
                <div key={name} className="grid gap-1 py-4 sm:grid-cols-[13rem_1fr] sm:gap-6">
                  <dt className="font-display text-xl font-semibold">{name}</dt>
                  <dd className="text-[15px] leading-relaxed text-ink/75">{example}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {/* ------------------------------------------------------------ cómo funciona */}
        <section id="como-funciona" className="scroll-mt-16 border-y border-ink/10 bg-paper-2">
          <div className="mx-auto max-w-6xl px-5 py-20 sm:px-6 lg:py-24">
            <h2 className={`${H2} max-w-2xl`}>Tu recepcionista, lista en tres pasos</h2>
            <ol className="mt-12 grid gap-10 md:grid-cols-3 md:gap-8">
              {[
                ["1", "Crea tu cuenta", `Registra tu negocio y elige tu giro en un minuto. Tienes ${TRIAL_DAYS} días de prueba sin dar tarjeta. Revisamos cada cuenta nueva y la activamos, normalmente el mismo día hábil.`],
                ["2", "Cuéntale cómo trabajas", "Carga tus servicios, precios, horarios y a tu equipo, y conecta tu número de WhatsApp. Ella solo responde con lo que tú le enseñas."],
                ["3", "Ella atiende, tú decides", "Contesta, agenda y recuerda. Empieza en modo «copiloto» (tú apruebas cada respuesta) y pasa a automático cuando confíes en ella."],
              ].map(([n, t, d]) => (
                <li key={n} className="border-t-2 border-ink pt-5">
                  <span className="font-display text-3xl font-semibold leading-none text-teal-700 sm:text-4xl">{n}</span>
                  <h3 className="mt-4 text-xl font-semibold">{t}</h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-ink/75">{d}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ------------------------------------------------------------ qué incluye */}
        <section id="que-incluye" className="mx-auto max-w-6xl scroll-mt-16 px-5 py-20 sm:px-6 lg:py-24">
          <h2 className={`${H2} max-w-3xl`}>Todo lo que hace una recepción, sin contratar a nadie más</h2>

          <div className="mt-12 grid gap-5 lg:grid-cols-6">
            <article className={`${CARD} lg:col-span-3`}>
              <h3 className="font-display text-2xl font-semibold">Agenda citas reales</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-ink/75">
                Ofrece solo horarios libres según tu agenda, tu equipo y tus festivos. Nunca empalma dos citas.
              </p>
              <div className="mt-5 rounded-xl bg-paper p-4 ring-1 ring-ink/10">
                <p className="mb-3 text-[13px] font-semibold">Mañana · con Karla</p>
                <Slots slots={[["4:00", true], ["4:45", true], ["5:30", true], ["6:15", false]]} />
              </div>
            </article>

            <article className={`${CARD} lg:col-span-3`}>
              <h3 className="font-display text-2xl font-semibold">Recordatorios automáticos</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-ink/75">
                Avisa a tus clientes un día antes y unas horas antes de su cita, y les deja confirmar o cancelar.
              </p>
              <div className="mt-5 space-y-2 rounded-xl bg-[#efeae2] p-4">
                <Msg who="out">Hola Laura, te recordamos tu cita de mañana a las <b>4:45 pm</b> en Estética Luna.</Msg>
                <div className="flex justify-end gap-2 text-[13px] font-semibold">
                  <span className="rounded-lg bg-white px-3 py-1.5 text-teal-800 shadow-sm">Confirmar</span>
                  <span className="rounded-lg bg-white px-3 py-1.5 text-ink/70 shadow-sm">Cancelar</span>
                </div>
              </div>
            </article>

            <article className={`${CARD} lg:col-span-2`}>
              <h3 className="font-display text-2xl font-semibold">Pasa a una persona cuando hace falta</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-ink/75">
                Si hay una queja, una urgencia o algo que no sabe, no inventa: te avisa y te deja un resumen de lo que quiere el cliente y por qué lo pasó.
              </p>
              <div className="mt-5">
                <Alert title="Un cliente reporta una urgencia" text="Pasó la conversación a tu equipo con el resumen." />
              </div>
            </article>

            <article className={`${CARD} lg:col-span-2`}>
              <h3 className="font-display text-2xl font-semibold">Tú tienes el control</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-ink/75">
                Elige cuánta libertad le das, y toma cualquier conversación cuando quieras.
              </p>
              <div className="mt-5 grid gap-2 text-[13px] font-semibold" role="img" aria-label="Modos de autonomía: aprobar todo, solo agenda o automático">
                <span className="rounded-lg bg-teal-700 px-3 py-2 text-white">Aprobar cada respuesta</span>
                <span className="rounded-lg bg-paper px-3 py-2 ring-1 ring-ink/15">Aprobar solo las de agenda</span>
                <span className="rounded-lg bg-paper px-3 py-2 ring-1 ring-ink/15">Que trabaje sola</span>
              </div>
            </article>

            <article className={`${CARD} lg:col-span-2`}>
              <h3 className="font-display text-2xl font-semibold">Atiende por WhatsApp</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-ink/75">
                Contesta en segundos, con un tono amable, y entiende notas de voz. Usa el número de WhatsApp Business de tu negocio.
              </p>
              <ul className="mt-5 space-y-2 text-[14px] text-ink/80">
                {["Responde en segundos, a cualquier hora", "Entiende notas de voz", "Se presenta siempre como asistente virtual"].map((t) => (
                  <li key={t} className="flex gap-2"><Tick /> {t}</li>
                ))}
              </ul>
            </article>

            <article className="grid gap-6 rounded-3xl bg-deep p-6 text-white sm:grid-cols-2 sm:items-center lg:col-span-6 lg:p-8">
              <div>
                <span className="rounded-full bg-amber-300 px-2.5 py-0.5 text-xs font-semibold text-amber-950">Complemento</span>
                <h3 className="mt-3 font-display text-2xl font-semibold sm:text-3xl">También atiende llamadas</h3>
                <p className="mt-2 leading-relaxed text-teal-50/85">
                  Una voz con acento mexicano contesta el teléfono, resuelve dudas y agenda. Se contrata aparte; pregúntanos.
                </p>
              </div>
              <CallCard />
            </article>
          </div>

          <ul className="mt-8 grid gap-x-8 gap-y-5 border-t border-ink/15 pt-8 sm:grid-cols-3">
            {[
              ["Estadísticas de tu negocio", "Mensajes atendidos, citas agendadas, tiempo de respuesta y seguimiento, para ver cuánto trabajo te quita.", null],
              ["Se lleva bien con tu calendario", "Las citas confirmadas pueden aparecer en tu Google Calendar para que nadie tenga que capturarlas dos veces.", null],
              ["Messenger e Instagram", "La misma asistente, en los mensajes de tu página de Facebook y de tu Instagram, en la misma bandeja.", "Próximamente"],
            ].map(([t, d, tag]) => (
              <li key={t as string}>
                <p className="flex items-center gap-2 font-semibold">
                  {t}
                  {tag && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">{tag}</span>}
                </p>
                <p className="mt-1 text-sm leading-relaxed text-ink/75">{d}</p>
              </li>
            ))}
          </ul>
        </section>

        {/* ------------------------------------------------------------ confianza */}
        <section className="border-y border-ink/10 bg-paper-2">
          <div className="mx-auto grid max-w-6xl items-start gap-12 px-5 py-20 sm:px-6 lg:grid-cols-[0.85fr_1.15fr] lg:py-24">
            <div>
              <h2 className={H2}>Que atiendan a tus clientes como tú lo harías</h2>
              <p className="mt-5 leading-relaxed text-ink/75">
                Jovia no es un chatbot genérico. Conoce los servicios y horarios de <em>tu</em> negocio, y está hecha para no inventar precios, horarios ni consejos que no le corresponden.
              </p>
            </div>
            <ul className="grid gap-5 sm:grid-cols-2">
              {[
                ["No inventa", "Responde con los datos que cargaste. Si no los tiene, avisa a tu equipo en lugar de adivinar."],
                ["Sabe cuándo parar", "Ante una urgencia, una queja o algo que no sabe, pasa de inmediato la conversación a una persona de tu equipo, sin dar diagnósticos ni asesoría."],
                ["Tus datos, separados de los demás", "Cada negocio tiene su información aislada y protegida, y los accesos se guardan cifrados."],
                ["Tú decides", "Puedes revisar cada conversación y cada decisión que tomó."],
              ].map(([t, d]) => (
                <li key={t} className="rounded-3xl bg-white p-6 ring-1 ring-ink/10">
                  <p className="flex gap-2.5 font-semibold"><Tick /> {t}</p>
                  <p className="mt-1.5 text-[15px] leading-relaxed text-ink/75">{d}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* ------------------------------------------------------------ precios */}
        <section id="precios" className="mx-auto max-w-6xl scroll-mt-16 px-5 py-20 sm:px-6 lg:py-24">
          <div className="max-w-2xl">
            <h2 className={H2}>Empieza gratis. Elige el plan cuando estés listo.</h2>
            <p className="mt-4 leading-relaxed text-ink/75">{TRIAL_DAYS} días de prueba sin tarjeta. Precios en pesos mexicanos al mes, IVA incluido. Sin plazo forzoso.</p>
          </div>
          <div className="mt-12 grid gap-6 lg:grid-cols-3">
            {PLAN_IDS.map((id) => {
              const p = PLANS[id];
              const featured = id === "profesional";
              return (
                <div key={id} className={`relative flex flex-col rounded-3xl p-7 ${featured ? "bg-deep text-white shadow-xl" : "bg-white ring-1 ring-ink/10"}`}>
                  {featured && <span className="absolute -top-3 left-7 rounded-full bg-amber-300 px-3 py-0.5 text-xs font-semibold text-amber-950">Recomendado</span>}
                  <h3 className="font-display text-2xl font-semibold">{p.name}</h3>
                  <p className={`mt-1 text-sm ${featured ? "text-teal-50/80" : "text-ink/70"}`}>{p.tagline}</p>
                  <p className="mt-5 flex items-baseline gap-1">
                    <span className="font-display text-4xl font-semibold tracking-tight tabular-nums">${p.priceMxn.toLocaleString("es-MX")}</span>
                    <span className={`text-sm ${featured ? "text-teal-50/80" : "text-ink/70"}`}>MXN / mes</span>
                  </p>
                  <ul className={`mt-6 flex-1 space-y-2.5 text-[15px] ${featured ? "text-teal-50" : "text-ink/85"}`}>
                    {p.features.map((f) => (
                      <li key={f} className="flex gap-2"><Tick light={featured} /> {f}</li>
                    ))}
                  </ul>
                  <a
                    href={signup}
                    className={`mt-7 inline-flex min-h-12 items-center justify-center rounded-xl px-5 py-3 text-base font-semibold transition duration-150 ease-out active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${
                      featured ? "bg-white text-deep hover:-translate-y-px hover:bg-teal-50 focus-visible:ring-white focus-visible:ring-offset-deep" : "text-teal-800 ring-1 ring-teal-700/40 hover:bg-teal-50 focus-visible:ring-teal-600"
                    }`}
                  >
                    Probar {TRIAL_DAYS} días gratis
                  </a>
                </div>
              );
            })}
          </div>
          <div className="mt-10 max-w-3xl rounded-3xl bg-white p-6 text-sm leading-relaxed text-ink/75 ring-1 ring-ink/10">
            <p className="text-base font-semibold text-ink">Lo que se paga aparte, con transparencia</p>
            <ul className="mt-3 space-y-3">
              <li><b className="text-ink">Mensajes de WhatsApp:</b> Meta cobra directamente a tu cuenta algunos mensajes. Las primeras 1,000 respuestas al mes por número son gratis; después, centavos por mensaje, igual que los recordatorios de cita. Necesitas un método de pago en tu cuenta de Meta.</li>
              <li><b className="text-ink">Llamadas con IA:</b> se contratan como complemento, por minutos.</li>
            </ul>
          </div>
        </section>

        {/* ------------------------------------------------------------ preguntas */}
        <section id="preguntas" className="mx-auto max-w-3xl scroll-mt-16 px-5 pb-20 sm:px-6 lg:pb-24">
          <h2 className={`${H2} text-center`}>Preguntas frecuentes sobre Jovia</h2>
          <div className="mt-10">
            <Faq items={FAQ} />
          </div>
        </section>

        {/* ------------------------------------------------------------ cierre */}
        <section className="bg-deep text-white">
          <div className="mx-auto max-w-4xl px-5 py-24 text-center sm:px-6 lg:py-32">
            <h2 className="font-display text-4xl font-semibold leading-[1.05] tracking-tight sm:text-6xl">Que ningún mensaje se quede sin respuesta</h2>
            <p className="mx-auto mt-5 max-w-xl text-lg text-teal-50/85">Crea tu cuenta en un minuto y prueba Jovia {TRIAL_DAYS} días, sin dar tarjeta.</p>
            <a
              href={signup}
              className="mt-9 inline-flex min-h-12 items-center justify-center rounded-xl bg-white px-7 py-3 text-base font-semibold text-deep transition duration-150 ease-out hover:-translate-y-px hover:bg-teal-50 active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-deep"
            >
              Crear mi cuenta gratis
            </a>
          </div>
        </section>
      </main>

      <LandingFooter links={[["/privacidad", "Aviso de privacidad"], ["/terminos", "Condiciones del servicio"], [login, "Iniciar sesión"], [signup, "Crear cuenta"]]} />
    </div>
  );
}

/* ------------------------------------------------------------------ datos */

const INDUSTRIES: Array<[string, string]> = [
  ["Clínicas y consultorios", "Agenda consultas, recuerda la cita y pasa de inmediato a una persona cuando hay una urgencia."],
  ["Estéticas, barberías y spas", "Reserva con la estilista o el barbero que prefiere el cliente y evita huecos en la agenda."],
  ["Veterinarias", "Pide los datos de la mascota, agenda la consulta o la estética y vigila las urgencias."],
  ["Gimnasios y estudios", "Reserva clases y clases muestra, y contesta horarios, cupos y membresías."],
  ["Talleres automotrices", "Toma los datos del vehículo y la falla, y agenda la revisión sin llamadas perdidas."],
  ["Despachos y servicios profesionales", "Agenda la primera asesoría y avisa al instante cuando hay un plazo que corre."],
  ["Escuelas, academias y talleres", "Agenda visitas y clases de prueba, y resuelve las dudas de siempre."],
  ["Y cualquier negocio con citas", "Si tus clientes preguntan, reservan o confirman por WhatsApp, Jovia puede atenderlos."],
];

const FAQ: Array<[string, string]> = [
  ["¿Necesito tarjeta para probarlo?", `No. Tienes ${TRIAL_DAYS} días de prueba sin tarjeta. Al terminar eliges un plan; si no lo haces, el asistente simplemente deja de responder.`],
  ["¿Cuánto tarda en estar funcionando?", "Crear la cuenta toma un minuto. Revisamos cada cuenta nueva antes de activarla (normalmente el mismo día hábil). Mientras tanto puedes cargar tus servicios, horarios y preguntas frecuentes."],
  ["¿Puede equivocarse o inventar cosas?", "Está diseñada para contestar solo con la información que tú le cargas: servicios, precios, horarios y políticas. Si no la tiene, o si el cliente se queja o tiene una urgencia, te avisa y te pasa la conversación con un resumen. Además puedes empezar en modo «copiloto» y aprobar cada respuesta."],
  ["¿Mis clientes sabrán que hablan con una IA?", "Sí. Se presenta como asistente virtual en su primer mensaje. Nunca finge ser una persona."],
  ["¿Necesito cambiar mi número de WhatsApp?", "No. Conectas el número de WhatsApp Business de tu negocio a tu cuenta de Meta. Si necesitas ayuda, te acompañamos en la conexión."],
  ["¿Qué pasa con los datos de mis clientes?", "Cada negocio tiene su información separada de las demás y los accesos se guardan cifrados. Lee nuestro aviso de privacidad para el detalle: puedes pedir que borremos tus datos cuando quieras."],
  ["¿Funciona para mi tipo de negocio?", "Sí: sirve para cualquier negocio que trabaje con citas o reservas, y hay una versión para restaurantes (pedidos y reservación de mesas). Al registrarte eliges tu giro (clínica, estética, veterinaria, gimnasio, taller, despacho u otro) y ella ya sabe qué datos pedir y qué casos pasar a tu equipo. Tú le cargas tus propios servicios, precios y horarios."],
  ["¿Puedo cancelar cuando quiera?", "Sí, sin plazo forzoso. Si cancelas, conservas el acceso hasta el final del periodo que ya pagaste."],
];
