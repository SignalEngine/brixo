// Camera photo -> max 1600 px long edge, JPEG 0.85, base64 (no data: prefix).
export async function shrink(file: File): Promise<string> {
  const bmp = await createImageBitmap(file)
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
  const cv = document.createElement('canvas')
  cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k)
  cv.getContext('2d')!.drawImage(bmp, 0, 0, cv.width, cv.height)
  const blob = await new Promise<Blob | null>((r) => cv.toBlob(r, 'image/jpeg', 0.85))
  if (!blob) throw new Error('encode')
  return toBase64(blob)
}

export const toBase64 = (b: Blob) => new Promise<string>((res, rej) => {
  const fr = new FileReader()
  fr.onload = () => res(String(fr.result).split(',')[1] ?? '')
  fr.onerror = () => rej(fr.error)
  fr.readAsDataURL(b)
})
