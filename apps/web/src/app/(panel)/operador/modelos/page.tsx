import { isOperator } from "@empleado/db";
import { redirect } from "next/navigation";
import { OperatorModelsView } from "@/components/operator-models-view";
import { getDb } from "@/lib/server";
import { requireValidSession } from "@/lib/session";

export const metadata = { title: "Modelos de IA · Operador" };

export default async function OperatorModelsPage() {
  const { ctx } = await requireValidSession();
  if (!(await isOperator(getDb(), ctx.userId))) redirect("/bandeja");
  return <OperatorModelsView />;
}
