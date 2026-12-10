import { NextResponse } from "next/server";
import { buildMatrix, MATRIX_DIMENSIONS, matrixRanges } from "@/engine/matrix";

export async function GET() {
  return NextResponse.json({ dimensions: MATRIX_DIMENSIONS, ranges: matrixRanges(), cells: buildMatrix() });
}
