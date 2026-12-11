import { NextResponse } from "next/server"
import { AuthError } from "./auth"
import { ValidationError } from "./store"

export function errorResponse(error: unknown) {
  if (error instanceof AuthError) {
    return NextResponse.json({ error: error.message }, { status: 401 })
  }
  if (error instanceof ValidationError) {
    return NextResponse.json({ error: error.message }, { status: 400 })
  }
  console.error(error)
  return NextResponse.json({ error: "Something went wrong" }, { status: 500 })
}
