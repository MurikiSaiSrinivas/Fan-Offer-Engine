import { NextResponse } from "next/server";
import { buildMatrix, MATRIX_DIMENSIONS } from "@/engine/matrix";

export async function GET() {
  return NextResponse.json({ dimensions: MATRIX_DIMENSIONS, cells: buildMatrix() });
}
