import { PLANS, PLAN_IDS, TRIAL_DAYS } from "@empleado/shared/plans";
import { redirect } from "next/navigation";
import { VERTICAL_IDS } from "@empleado/shared/verticals";
import { AuthShell } from "@/components/auth-shell";
import { SignupForm } from "@/components/signup-form";
import { getValidSession } from "@/lib/session";

export const dynamic = "force-dynamic";
export const metadata = { title: "Crear cuenta · Jovia" };

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ giro?: string }> }) {
  if (await getValidSession()) redirect("/bandeja");
  // Las portadas por giro (por ejemplo «Para restaurantes») mandan aqui con el giro ya elegido: /registro?giro=taqueria
  const giro = (await searchParams).giro;
  const initialVertical = (VERTICAL_IDS as readonly string[]).includes(giro ?? "") ? giro : undefined;
  return (
    <AuthShell
      title={`Prueba Jovia ${TRIAL_DAYS} días gratis`}
      subtitle={`Un asistente que atiende y agenda por WhatsApp. Sin tarjeta para empezar; desde $${PLANS[PLAN_IDS[0]!].priceMxn} MXN al mes después.`}
      footer={
        <>
          ¿Ya tienes cuenta?{" "}
          <a href="/login" className="font-semibold text-teal-700 underline-offset-4 hover:underline">
            Inicia sesión
          </a>
        </>
      }
    >
      <SignupForm initialVertical={initialVertical} />
    </AuthShell>
  );
}
