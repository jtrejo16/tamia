import { PLANS, PLAN_IDS, TRIAL_DAYS } from "@empleado/shared/plans";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DemoTester } from "@/components/demo-tester";
import { LiveChat, type ScriptLine } from "@/components/live-chat";
import { Alert, CallCard, Faq, LandingFooter, LandingHeader, Msg, Slots, Tick } from "@/components/restaurant-landing-parts";
import { Icon, IndustryChip, Marquee, OrbitArt } from "@/components/visuals";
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
  // Verificacion del dominio jovia.mx en Meta (Configuracion del negocio de Renova Capital). Es publico: no es un secreto.
  verification: { other: { "facebook-domain-verification": "ptizvs0bzb6p4kpm89qzwj1tthxw8z" } },
};

const H2 = "display text-4xl sm:text-6xl";
const CARD = "reveal rounded-[2rem] bg-white p-6 ring-1 ring-ink/10 sm:p-7";
const BTN_LIGHT =
  "inline-flex min-h-12 items-center justify-center rounded-full bg-white px-7 py-3 text-base font-semibold text-night transition duration-150 ease-out hover:-translate-y-px hover:bg-teal-50 active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-night";
const BTN_GLASS =
  "glass inline-flex min-h-12 items-center justify-center rounded-full px-7 py-3 text-base font-semibold text-white transition duration-150 ease-out hover:bg-white/15 active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-white";
const rise = (i: number) => ({ "--i": i }) as React.CSSProperties;

const HERO_SCRIPT: ScriptLine[] = [
  { who: "in", text: "Hola, quiero cita para corte y peinado mañana por la tarde" },
  { who: "out", text: <>¡Hola! Soy la asistente virtual de Estética Luna. Mañana tengo libre a las <b>4:00</b>, <b>4:45</b> o <b>5:30 pm</b> con Karla. ¿Cuál te acomoda?</> },
  { who: "in", text: "A las 4:45" },
  { who: "out", text: "Perfecto. ¿Me das tu nombre completo para apartarla?" },
  { who: "in", text: "Laura Méndez" },
  { who: "out", text: <>Listo, Laura: tu <b>corte y peinado</b> quedó mañana a las <b>4:45 pm</b> con Karla. Te mando un recordatorio antes.</> },
];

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
        dark
        homeHref="#inicio"
        login={login}
        signup={signup}
        nav={[["#probar", "Pruébala"], ["#giros", "Para tu negocio"], ["/restaurantes", "Restaurantes"], ["#como-funciona", "Cómo funciona"], ["#precios", "Precios"]]}
      />

      <main id="inicio">
        {/* ------------------------------------------------------------ héroe */}
        <section className="aurora -mt-16 pt-16">
          <i className="aurora-c" />
          <div className="aurora-grid" />

          <div className="mx-auto max-w-6xl px-5 pb-6 pt-14 text-center sm:px-6 lg:pt-20">
            <a href="#probar" className="rl-rise glass inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-medium text-white/90 transition duration-150 ease-out hover:bg-white/15 active:scale-[0.97]" style={rise(0)}>
              <span className="rl-pulse h-2 w-2 rounded-full bg-teal-400" aria-hidden /> Nuevo: pruébala aquí mismo, sin cuenta <span aria-hidden>→</span>
            </a>
            <h1 className="display rl-rise mx-auto mt-7 max-w-5xl text-[2.7rem] sm:text-7xl lg:text-[5.75rem]" style={rise(1)}>
              Tu recepcionista con IA. <span className="text-teal-300">Siempre disponible.</span>
            </h1>
            <p className="rl-rise mx-auto mt-6 max-w-2xl text-lg leading-relaxed text-white/75 sm:text-xl" style={rise(2)}>
              Jovia contesta a tus clientes por WhatsApp, resuelve sus dudas, <strong className="font-semibold text-white">agenda sus citas</strong> y les manda recordatorios. Tú atiendes a quien tienes enfrente; ella atiende al resto.
            </p>
            <div className="rl-rise mt-9 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center" style={rise(3)}>
              <a href={signup} className={BTN_LIGHT}>
                Prueba {TRIAL_DAYS} días gratis
              </a>
              <a href="#probar" className={BTN_GLASS}>
                Hablar con la demo
              </a>
            </div>
            <p className="rl-rise mt-5 text-sm text-white/80" style={rise(4)}>
              Sin tarjeta para empezar · se configura en minutos · cancelas cuando quieras
            </p>
          </div>

          <div className="relative mx-auto mt-10 max-w-6xl overflow-hidden px-5 pb-16 sm:px-6 lg:pb-24">
            <OrbitArt />
            <div className="relative mx-auto w-full max-w-[330px]">
              <div className="float-slow">
                <LiveChat initials="EL" name="Estética Luna" script={HERO_SCRIPT} />
              </div>

              <div className="glass rl-pop mt-5 rounded-2xl p-4 text-[13px] text-white lg:absolute lg:-left-72 lg:top-24 lg:mt-0 lg:w-60" style={{ "--d": "2.2s" } as React.CSSProperties}>
                <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-teal-300">
                  <span className="rl-pulse h-2 w-2 rounded-full bg-teal-400" aria-hidden /> Cita nueva
                </p>
                <p className="mt-1.5 font-semibold">Laura Méndez · mañana 4:45 pm</p>
                <p className="text-white/75">Corte y peinado con Karla</p>
              </div>
              <div className="glass rl-pop mt-3 rounded-2xl p-4 text-[13px] text-white lg:absolute lg:-right-72 lg:bottom-28 lg:mt-0 lg:w-60" style={{ "--d": "2.8s" } as React.CSSProperties}>
                <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-amber-300">
                  <Icon name="bell" className="h-4 w-4" /> Recordatorio enviado
                </p>
                <p className="mt-1.5 text-white/90">«Hola Laura, te esperamos mañana a las 4:45 pm.»</p>
              </div>
            </div>
          </div>

          <div className="pb-14">
            <Marquee>
              {INDUSTRIES.map(([name, , icon, tone]) => (
                <IndustryChip key={name} icon={icon} label={name} tone={tone} />
              ))}
            </Marquee>
          </div>
        </section>

        {/* ------------------------------------------------------------ probador */}
        <section id="probar" className="aurora scroll-mt-16 border-t border-white/10">
          <i className="aurora-c" />
          <div className="aurora-grid" />
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-5 py-20 sm:px-6 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16 lg:py-28">
            <div>
              <p className="glass inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-sm font-medium text-teal-200">
                <Icon name="spark" className="h-4 w-4" /> Demostración en vivo
              </p>
              <h2 className="display mt-5 text-4xl sm:text-6xl">Pregúntale lo que le preguntaría tu cliente</h2>
              <p className="mt-5 max-w-md text-lg leading-relaxed text-white/75">
                Elige un negocio de ejemplo y escribe como lo haría tu cliente: precios, horarios, una cita, un pedido. Contesta con IA de verdad, solo con los datos de ese negocio.
              </p>
              <ul className="mt-7 space-y-3 text-[15px] text-white/85">
                {["Sin cuenta ni datos tuyos: el negocio es inventado", "Si no sabe algo, lo pasa a una persona en lugar de inventar", "Con tu negocio sería igual, pero con tu menú, tus precios y tu agenda"].map((t) => (
                  <li key={t} className="flex gap-2.5">
                    <Tick light /> {t}
                  </li>
                ))}
              </ul>
              <a href={signup} className={`${BTN_LIGHT} mt-9`}>
                Quiero esto en mi negocio
              </a>
            </div>
            <DemoTester signupHref={signup} />
          </div>
        </section>

        {/* ------------------------------------------------------------ problema */}
        <section className="mx-auto max-w-6xl px-5 py-24 sm:px-6 lg:py-32">
          <h2 className={`${H2} reveal max-w-4xl`}>Un mensaje sin respuesta es un cliente que se va con la competencia</h2>
          <div className="mt-14 grid gap-px overflow-hidden rounded-[2rem] bg-ink/10 ring-1 ring-ink/10 lg:grid-cols-3">
            {[
              ["bell", "Escriben cuando tú no puedes", "En la noche, en domingo o con las manos ocupadas. Quien pregunta por una cita casi siempre le escribe a más de un negocio."],
              ["chat", "Siempre las mismas preguntas", "Precios, horarios, ubicación, formas de pago. Tú o tu equipo las contestan decenas de veces a la semana."],
              ["calendar", "Citas que se pierden", "Sin recordatorio, la gente olvida su cita. Cada hueco vacío en la agenda es ingreso que no regresa."],
            ].map(([icon, t, d]) => (
              <div key={t} className="reveal bg-paper p-7 sm:p-9">
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-night text-teal-300">
                  <Icon name={icon as string} className="h-6 w-6" />
                </span>
                <h3 className="display mt-6 text-2xl">{t}</h3>
                <p className="mt-3 leading-relaxed text-ink/75">{d}</p>
              </div>
            ))}
          </div>
        </section>

        {/* ------------------------------------------------------------ giros */}
        <section id="giros" className="scroll-mt-16 border-y border-ink/10 bg-paper-2">
          <div className="mx-auto grid max-w-6xl gap-12 px-5 py-24 sm:px-6 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16 lg:py-32">
            <div>
              <h2 className={`${H2} reveal`}>Si trabajas con citas o reservas, Jovia se adapta a ti</h2>
              <p className="reveal mt-5 max-w-md leading-relaxed text-ink/75">
                Al registrarte eliges tu giro y ella ya sabe qué datos pedir y qué casos pasar a tu equipo. Tú le cargas tus servicios, precios y horarios. ¿Tu giro no está? Elige «Otro tipo de negocio»: funciona igual de bien.
              </p>
              <div className="aurora reveal mt-8 rounded-[2rem] p-7">
                <p className="leading-relaxed text-white/90">
                  <b className="text-white">¿Tienes una taquería, pizzería o restaurante?</b> Jovia también toma pedidos para recoger o a domicilio y reserva mesas.
                </p>
                <a href="/restaurantes" className={`${BTN_LIGHT} mt-5`}>
                  Ver Jovia para restaurantes
                </a>
              </div>
            </div>
            <dl className="divide-y divide-ink/15 border-y border-ink/15">
              {INDUSTRIES.map(([name, example, icon, tone]) => (
                <div key={name} className="reveal grid grid-cols-[3rem_1fr] gap-x-4 gap-y-1 py-5 sm:grid-cols-[3rem_14rem_1fr] sm:gap-x-6">
                  <span className={`row-span-2 flex h-12 w-12 items-center justify-center rounded-2xl text-white sm:row-span-1 ${tone}`}>
                    <Icon name={icon} className="h-6 w-6" />
                  </span>
                  <dt className="display self-center text-xl">{name}</dt>
                  <dd className="col-start-2 text-[15px] leading-relaxed text-ink/75 sm:col-start-3 sm:self-center">{example}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {/* ------------------------------------------------------------ cómo funciona */}
        <section id="como-funciona" className="mx-auto max-w-6xl scroll-mt-16 px-5 py-24 sm:px-6 lg:py-32">
          <h2 className={`${H2} reveal max-w-3xl`}>Tu recepcionista, lista en tres pasos</h2>
          <ol className="mt-14 grid gap-5 md:grid-cols-3">
            {[
              ["1", "Crea tu cuenta", `Registra tu negocio y elige tu giro en un minuto. Tienes ${TRIAL_DAYS} días de prueba sin dar tarjeta. Revisamos cada cuenta nueva y la activamos, normalmente el mismo día hábil.`],
              ["2", "Cuéntale cómo trabajas", "Carga tus servicios, precios, horarios y a tu equipo, y conecta tu número de WhatsApp. Ella solo responde con lo que tú le enseñas."],
              ["3", "Ella atiende, tú decides", "Contesta, agenda y recuerda. Empieza en modo «copiloto» (tú apruebas cada respuesta) y pasa a automático cuando confíes en ella."],
            ].map(([n, t, d]) => (
              <li key={n} className="reveal aurora rounded-[2rem] p-7 sm:p-8">
                <span className="display text-6xl text-teal-300">{n}</span>
                <h3 className="display mt-6 text-2xl">{t}</h3>
                <p className="mt-3 text-[15px] leading-relaxed text-white/80">{d}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* ------------------------------------------------------------ qué incluye */}
        <section id="que-incluye" className="border-y border-ink/10 bg-paper-2">
          <div className="mx-auto max-w-6xl scroll-mt-16 px-5 py-24 sm:px-6 lg:py-32">
            <h2 className={`${H2} reveal max-w-4xl`}>Todo lo que hace una recepción, sin contratar a nadie más</h2>

            <div className="mt-14 grid gap-5 lg:grid-cols-6">
              <article className={`${CARD} lg:col-span-3`}>
                <h3 className="display text-3xl">Agenda citas reales</h3>
                <p className="mt-2 text-[15px] leading-relaxed text-ink/75">Ofrece solo horarios libres según tu agenda, tu equipo y tus festivos. Nunca empalma dos citas.</p>
                <div className="mt-6 rounded-2xl bg-paper p-5 ring-1 ring-ink/10">
                  <p className="mb-3 text-[13px] font-semibold">Mañana · con Karla</p>
                  <Slots slots={[["4:00", true], ["4:45", true], ["5:30", true], ["6:15", false]]} />
                </div>
              </article>

              <article className={`${CARD} lg:col-span-3`}>
                <h3 className="display text-3xl">Recordatorios automáticos</h3>
                <p className="mt-2 text-[15px] leading-relaxed text-ink/75">Avisa a tus clientes un día antes y unas horas antes de su cita, y les deja confirmar o cancelar.</p>
                <div className="mt-6 space-y-2 rounded-2xl bg-[#efeae2] p-5">
                  <Msg who="out">Hola Laura, te recordamos tu cita de mañana a las <b>4:45 pm</b> en Estética Luna.</Msg>
                  <div className="flex justify-end gap-2 text-[13px] font-semibold">
                    <span className="rounded-lg bg-white px-3 py-1.5 text-teal-800 shadow-sm">Confirmar</span>
                    <span className="rounded-lg bg-white px-3 py-1.5 text-ink/70 shadow-sm">Cancelar</span>
                  </div>
                </div>
              </article>

              <article className={`${CARD} lg:col-span-2`}>
                <h3 className="display text-2xl">Pasa a una persona cuando hace falta</h3>
                <p className="mt-2 text-[15px] leading-relaxed text-ink/75">Si hay una queja, una urgencia o algo que no sabe, no inventa: te avisa y te deja un resumen de lo que quiere el cliente y por qué lo pasó.</p>
                <div className="mt-6">
                  <Alert title="Un cliente reporta una urgencia" text="Pasó la conversación a tu equipo con el resumen." />
                </div>
              </article>

              <article className={`${CARD} lg:col-span-2`}>
                <h3 className="display text-2xl">Tú tienes el control</h3>
                <p className="mt-2 text-[15px] leading-relaxed text-ink/75">Elige cuánta libertad le das, y toma cualquier conversación cuando quieras.</p>
                <div className="mt-6 grid gap-2 text-[13px] font-semibold" role="img" aria-label="Modos de autonomía: aprobar todo, solo agenda o automático">
                  <span className="rounded-xl bg-night px-3 py-2.5 text-white">Aprobar cada respuesta</span>
                  <span className="rounded-xl bg-paper px-3 py-2.5 ring-1 ring-ink/15">Aprobar solo las de agenda</span>
                  <span className="rounded-xl bg-paper px-3 py-2.5 ring-1 ring-ink/15">Que trabaje sola</span>
                </div>
              </article>

              <article className={`${CARD} lg:col-span-2`}>
                <h3 className="display text-2xl">Atiende por WhatsApp</h3>
                <p className="mt-2 text-[15px] leading-relaxed text-ink/75">Contesta en segundos, con un tono amable, y entiende notas de voz. Usa el número de WhatsApp Business de tu negocio.</p>
                <ul className="mt-6 space-y-2.5 text-[14px] text-ink/80">
                  {["Responde en segundos, a cualquier hora", "Entiende notas de voz", "Se presenta siempre como asistente virtual"].map((t) => (
                    <li key={t} className="flex gap-2">
                      <Tick /> {t}
                    </li>
                  ))}
                </ul>
              </article>

              <article className="reveal aurora grid gap-6 rounded-[2rem] p-7 sm:grid-cols-2 sm:items-center lg:col-span-6 lg:p-10">
                <div>
                  <span className="rounded-full bg-amber-300 px-2.5 py-0.5 text-xs font-semibold text-amber-950">Complemento</span>
                  <h3 className="display mt-4 text-3xl sm:text-4xl">También atiende llamadas</h3>
                  <p className="mt-3 leading-relaxed text-white/80">Una voz con acento mexicano contesta el teléfono, resuelve dudas y agenda. Se contrata aparte; pregúntanos.</p>
                </div>
                <CallCard />
              </article>
            </div>

            <ul className="mt-10 grid gap-x-8 gap-y-6 border-t border-ink/15 pt-10 sm:grid-cols-3">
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
          </div>
        </section>

        {/* ------------------------------------------------------------ confianza */}
        <section className="mx-auto grid max-w-6xl items-start gap-12 px-5 py-24 sm:px-6 lg:grid-cols-[0.85fr_1.15fr] lg:py-32">
          <div>
            <h2 className={`${H2} reveal`}>Que atiendan a tus clientes como tú lo harías</h2>
            <p className="reveal mt-5 leading-relaxed text-ink/75">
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
              <li key={t} className="reveal rounded-[2rem] bg-white p-6 ring-1 ring-ink/10">
                <p className="flex gap-2.5 font-semibold">
                  <Tick /> {t}
                </p>
                <p className="mt-1.5 text-[15px] leading-relaxed text-ink/75">{d}</p>
              </li>
            ))}
          </ul>
        </section>

        {/* ------------------------------------------------------------ precios */}
        <section id="precios" className="scroll-mt-16 border-t border-ink/10 bg-paper-2">
          <div className="mx-auto max-w-6xl px-5 py-24 sm:px-6 lg:py-32">
            <div className="max-w-3xl">
              <h2 className={`${H2} reveal`}>Empieza gratis. Elige el plan cuando estés listo.</h2>
              <p className="mt-5 leading-relaxed text-ink/75">{TRIAL_DAYS} días de prueba sin tarjeta. Precios en pesos mexicanos al mes, IVA incluido. Sin plazo forzoso.</p>
            </div>
            <div className="mt-14 grid gap-6 lg:grid-cols-3">
              {PLAN_IDS.map((id) => {
                const p = PLANS[id];
                const featured = id === "profesional";
                return (
                  <div key={id} className={`reveal relative flex flex-col rounded-[2rem] p-7 ${featured ? "aurora shadow-2xl" : "bg-white ring-1 ring-ink/10"}`}>
                    {featured && <span className="absolute -top-3 left-7 rounded-full bg-amber-300 px-3 py-0.5 text-xs font-semibold text-amber-950">Recomendado</span>}
                    <h3 className="display text-2xl">{p.name}</h3>
                    <p className={`mt-1 text-sm ${featured ? "text-white/75" : "text-ink/70"}`}>{p.tagline}</p>
                    <p className="mt-5 flex items-baseline gap-1">
                      <span className="display text-5xl tabular-nums">${p.priceMxn.toLocaleString("es-MX")}</span>
                      <span className={`text-sm ${featured ? "text-white/75" : "text-ink/70"}`}>MXN / mes</span>
                    </p>
                    <ul className={`mt-6 flex-1 space-y-2.5 text-[15px] ${featured ? "text-white/90" : "text-ink/85"}`}>
                      {p.features.map((f) => (
                        <li key={f} className="flex gap-2">
                          <Tick light={featured} /> {f}
                        </li>
                      ))}
                    </ul>
                    <a
                      href={signup}
                      className={`mt-7 inline-flex min-h-12 items-center justify-center rounded-full px-5 py-3 text-base font-semibold transition duration-150 ease-out active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${
                        featured ? "bg-white text-night hover:-translate-y-px hover:bg-teal-50 focus-visible:ring-white focus-visible:ring-offset-night" : "text-teal-800 ring-1 ring-teal-700/40 hover:bg-teal-50 focus-visible:ring-teal-600"
                      }`}
                    >
                      Probar {TRIAL_DAYS} días gratis
                    </a>
                  </div>
                );
              })}
            </div>
            <div className="mt-10 max-w-3xl rounded-[2rem] bg-white p-6 text-sm leading-relaxed text-ink/75 ring-1 ring-ink/10">
              <p className="text-base font-semibold text-ink">Lo que se paga aparte, con transparencia</p>
              <ul className="mt-3 space-y-3">
                <li>
                  <b className="text-ink">Mensajes de WhatsApp:</b> Meta cobra directamente a tu cuenta algunos mensajes. Las primeras 1,000 respuestas al mes por número son gratis; después, centavos por mensaje, igual que los recordatorios de cita. Necesitas un método de pago en tu cuenta de Meta.
                </li>
                <li>
                  <b className="text-ink">Llamadas con IA:</b> se contratan como complemento, por minutos.
                </li>
              </ul>
            </div>
          </div>
        </section>

        {/* ------------------------------------------------------------ preguntas */}
        <section id="preguntas" className="mx-auto max-w-3xl scroll-mt-16 px-5 py-24 sm:px-6 lg:py-32">
          <h2 className={`${H2} reveal text-center`}>Preguntas frecuentes sobre Jovia</h2>
          <div className="mt-12">
            <Faq items={FAQ} />
          </div>
        </section>

        {/* ------------------------------------------------------------ cierre */}
        <section className="aurora">
          <i className="aurora-c" />
          <div className="aurora-grid" />
          <div className="mx-auto max-w-4xl px-5 py-28 text-center sm:px-6 lg:py-40">
            <h2 className="display text-5xl sm:text-7xl">Que ningún mensaje se quede sin respuesta</h2>
            <p className="mx-auto mt-6 max-w-xl text-lg text-white/75">Crea tu cuenta en un minuto y prueba Jovia {TRIAL_DAYS} días, sin dar tarjeta.</p>
            <a href={signup} className={`${BTN_LIGHT} mt-10`}>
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

/** Giro, ejemplo, icono y color del icono. */
const INDUSTRIES: Array<[string, string, string, string]> = [
  ["Clínicas y consultorios", "Agenda consultas, recuerda la cita y pasa de inmediato a una persona cuando hay una urgencia.", "tooth", "bg-teal-600"],
  ["Estéticas, barberías y spas", "Reserva con la estilista o el barbero que prefiere el cliente y evita huecos en la agenda.", "scissors", "bg-rose-600"],
  ["Veterinarias", "Pide los datos de la mascota, agenda la consulta o la estética y vigila las urgencias.", "paw", "bg-amber-600"],
  ["Gimnasios y estudios", "Reserva clases y clases muestra, y contesta horarios, cupos y membresías.", "dumbbell", "bg-sky-600"],
  ["Talleres automotrices", "Toma los datos del vehículo y la falla, y agenda la revisión sin llamadas perdidas.", "wrench", "bg-slate-600"],
  ["Despachos y servicios profesionales", "Agenda la primera asesoría y avisa al instante cuando hay un plazo que corre.", "briefcase", "bg-indigo-600"],
  ["Escuelas, academias y talleres", "Agenda visitas y clases de prueba, y resuelve las dudas de siempre.", "book", "bg-teal-600"],
  ["Restaurantes y taquerías", "Toma pedidos para recoger o a domicilio y reserva mesas por aforo.", "utensils", "bg-orange-600"],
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
