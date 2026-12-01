
import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

if (!supabaseUrl || !supabaseKey) {
  throw new Error('Thiếu cấu hình kết nối Supabase')
}

export const supabase = createClient(supabaseUrl, supabaseKey)

export async function kiemTraKetNoi() {
  const { error } = await supabase.auth.getSession()

  if (error) {
    return `Có lỗi kết nối: ${error.message}`
  }

  return 'Đã khởi tạo Supabase Client thành công'
}
