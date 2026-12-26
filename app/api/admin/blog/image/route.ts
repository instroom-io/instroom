import { NextRequest, NextResponse } from "next/server"
import { v2 as cloudinary } from "cloudinary"
import { requireAdmin } from "@/lib/admin-auth"

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
})

const TYPES = ["image/png", "image/jpeg", "image/webp"]
// Vercel rejects request bodies over 4.5 MB before they reach this route.
const MAX_BYTES = 4 * 1024 * 1024

export async function POST(req: NextRequest) {
  const gate = await requireAdmin()
  if (gate) return gate

  const file = (await req.formData().catch(() => null))?.get("image")
  if (!(file instanceof File) || !TYPES.includes(file.type)) {
    return NextResponse.json({ error: "Choose a PNG, JPG or WebP image." }, { status: 400 })
  }
  if (file.size > MAX_BYTES) return NextResponse.json({ error: "The image can be up to 4 MB." }, { status: 400 })

  try {
    const base64 = Buffer.from(await file.arrayBuffer()).toString("base64")
    // A new file every time: a draft's image must not replace a live one.
    const uploaded = await cloudinary.uploader.upload(`data:${file.type};base64,${base64}`, {
      folder: "blog",
      resource_type: "image",
      transformation: [{ width: 2000, height: 2000, crop: "limit" }],
    })
    return NextResponse.json({ url: uploaded.secure_url })
  } catch (error) {
    console.error("[blog] image upload failed:", error)
    return NextResponse.json({ error: "The image wasn't uploaded. Please try again." }, { status: 502 })
  }
}
