import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth-shell";
import { LoginForm } from "@/components/login-form";
import { getValidSession } from "@/lib/session";

export const dynamic = "force-dynamic";
export const metadata = { title: "Iniciar sesión · Jovia" };

export default async function LoginPage() {
  // Solo se salta el login con una sesion que la base de datos confirma (no una cookie vieja o revocada).
  if (await getValidSession()) redirect("/bandeja");
  return (
    <AuthShell
      title="Bienvenido de vuelta"
      subtitle="Inicia sesión para atender a tus clientes."
      footer={
        <>
          ¿Aún no tienes cuenta?{" "}
          <a href="/registro" className="font-semibold text-teal-700 underline-offset-4 hover:underline">
            Pruébala gratis
          </a>
        </>
      }
    >
      <LoginForm />
    </AuthShell>
  );
}
