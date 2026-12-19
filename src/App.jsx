import { useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { supabase } from './supabaseClient'
import './App.css'
import TeacherDashboard from './TeacherDashboard'
import LeaderDashboard from './LeaderDashboard'
import MemberDashboard from './MemberDashboard'
import ClassBulletinView from './ClassBulletinView'

const SAVED_CLASS_CODE_KEY = 'lhhp_selected_class_code'

function slugifyName(input) {
  return String(input || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

async function fetchCurrentUserProfile(user) {
  const { data: rpcData, error: rpcError } = await supabase.rpc('get_my_profile')
  if (!rpcError && Array.isArray(rpcData) && rpcData.length > 0) {
    return rpcData[0]
  }
  if (!rpcError && rpcData && !Array.isArray(rpcData) && rpcData.role) {
    return rpcData
  }

  const { data, error } = await supabase
    .from('profiles')
    .select('role, is_active, full_name')
    .eq('id', user.id)
    .single()

  if (error) return null
  return data
}
const APP_HOME_URL = 'https://lop-hoc-hanh-phuc-phi.vercel.app'
function ClassShareQrCard({ classInfo }) {
  const canvasRef = useRef(null)
  const [copied, setCopied] = useState(false)
  const [qrReady, setQrReady] = useState(false)

  const classCode = String(classInfo?.class_code || '').trim().toUpperCase()
  const className = classInfo?.name || classCode
  const classUrl = `${window.location.origin}/?lop=${encodeURIComponent(classCode)}`

  useEffect(() => {
    let active = true
    if (!canvasRef.current || !classCode) return

    QRCode.toCanvas(
      canvasRef.current,
      classUrl,
      {
        width: 148,
        margin: 2,
        errorCorrectionLevel: 'H',
        color: { dark: '#0f172a', light: '#ffffff' },
      },
      (err) => {
        if (!active) return
        if (err) {
          setQrReady(false)
          return
        }

        const ctx = canvasRef.current.getContext('2d')
        if (ctx) {
          const size = canvasRef.current.width
          const box = Math.round(size * 0.22)
          const pos = Math.round((size - box) / 2)

          ctx.fillStyle = '#ffffff'
          ctx.fillRect(pos - 3, pos - 3, box + 6, box + 6)
          ctx.font = `${Math.round(box * 0.72)}px "Apple Color Emoji", "Segoe UI Emoji", sans-serif`
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText('🏫', size / 2, size / 2 + 1)
        }
        setQrReady(true)
      }
    )

    return () => {
      active = false
    }
  }, [classCode, classUrl])

  async function handleCopyLink() {
    try {
      await navigator.clipboard.writeText(classUrl)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  function handleDownloadPng() {
    if (!canvasRef.current) return
    const link = document.createElement('a')
    link.href = canvasRef.current.toDataURL('image/png')
    link.download = `qr-lop-${classCode.toLowerCase()}.png`
    link.click()
  }

  return (
    <section
      aria-label={`Mã QR truy cập lớp ${className}`}
      style={{
        margin: '22px auto 10px',
        padding: '16px 20px',
        maxWidth: '640px',
        background: '#ffffff',
        border: '1px solid #e2e8f0',
        borderRadius: '16px',
        boxShadow: '0 4px 12px rgba(15, 23, 42, 0.06)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '18px',
        flexWrap: 'wrap',
      }}
    >
      <div
        style={{
          padding: '6px',
          background: '#ffffff',
          border: '1px solid #cbd5e1',
          borderRadius: '12px',
          lineHeight: 0,
        }}
      >
        <canvas ref={canvasRef} />
      </div>

      <div style={{ textAlign: 'left', flex: '1 1 300px' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            marginBottom: '6px',
            flexWrap: 'wrap',
          }}
        >
          <span style={{ fontWeight: 700, fontSize: '15px', color: '#0f172a' }}>
            📱 QUÉT MÃ QR TRUY CẬP NHANH
          </span>
          <span
            style={{
              fontSize: '12px',
              fontWeight: 600,
              padding: '3px 10px',
              borderRadius: '999px',
              background: '#f1f5f9',
              color: '#334155',
              border: '1px solid #e2e8f0',
            }}
          >
            Lớp {className}
          </span>
        </div>

        <p style={{ margin: '0 0 12px', fontSize: '13.5px', color: '#475569', lineHeight: 1.45 }}>
          Dùng camera điện thoại hoặc Zalo quét mã để cùng tham gia rèn luyện và tương tác lớp học.
        </p>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={handleCopyLink}
            style={{
              padding: '7px 14px',
              fontSize: '12.5px',
              fontWeight: 600,
              borderRadius: '8px',
              border: 'none',
              background: '#0284c7',
              color: '#ffffff',
              cursor: 'pointer',
            }}
          >
            {copied ? 'Đã sao chép liên kết' : '🔗 Sao chép liên kết'}
          </button>

          <button
            type="button"
            onClick={handleDownloadPng}
            disabled={!qrReady}
            style={{
              padding: '7px 14px',
              fontSize: '12.5px',
              fontWeight: 600,
              borderRadius: '8px',
              border: '1px solid #cbd5e1',
              background: '#ffffff',
              color: '#334155',
              cursor: qrReady ? 'pointer' : 'not-allowed',
            }}
          >
            ⬇ Tải mã QR (PNG)
          </button>
        </div>
      </div>
    </section>
  )
}

function AppShareQrCard() {
  const canvasRef = useRef(null)
  const [copied, setCopied] = useState(false)
  const [qrReady, setQrReady] = useState(false)

  useEffect(() => {
    let active = true
    if (!canvasRef.current) return
    QRCode.toCanvas(
      canvasRef.current,
      APP_HOME_URL,
      { width: 140, margin: 2, color: { dark: '#0f172a', light: '#ffffff' } },
      (err) => {
        if (!active) return
        setQrReady(!err)
      }
    )
    return () => {
      active = false
    }
  }, [])

  async function handleCopyLink() {
    try {
      await navigator.clipboard.writeText(APP_HOME_URL)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  function handleDownloadPng() {
    if (!canvasRef.current) return
    const link = document.createElement('a')
    link.href = canvasRef.current.toDataURL('image/png')
    link.download = 'qr-lop-hoc-hanh-phuc.png'
    link.click()
  }

  return (
    <section
      aria-label="Mã QR truy cập ứng dụng"
      style={{
        margin: '22px auto 10px',
        padding: '14px 18px',
        maxWidth: '540px',
        background: '#ffffff',
        border: '1px solid #e2e8f0',
        borderRadius: '14px',
        boxShadow: '0 4px 12px rgba(15, 23, 42, 0.06)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '16px',
        flexWrap: 'wrap',
      }}
    >
      <div
        style={{
          padding: '6px',
          background: '#ffffff',
          border: '1px solid #cbd5e1',
          borderRadius: '10px',
          lineHeight: 0,
        }}
      >
        <canvas ref={canvasRef} />
      </div>

      <div style={{ textAlign: 'left', flex: '1 1 250px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
          <span style={{ fontWeight: 700, fontSize: '14.5px', color: '#0f172a' }}>
            QUÉT MÃ QR TRUY CẬP NHANH
          </span>
          <span
            style={{
              fontSize: '11.5px',
              fontWeight: 600,
              padding: '2px 8px',
              borderRadius: '999px',
              background: '#e0f2fe',
              color: '#0369a1',
            }}
          >
            Cổng chung
          </span>
        </div>

        <p style={{ margin: '0 0 10px', fontSize: '12.5px', color: '#475569', lineHeight: 1.45 }}>
          Mở giao diện chung của ứng dụng <strong>Lớp học hạnh phúc</strong>; sau đó chọn vai trò hoặc nhập mã lớp để trải nghiệm.
        </p>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={handleCopyLink}
            style={{
              padding: '6px 12px',
              fontSize: '12px',
              fontWeight: 600,
              borderRadius: '8px',
              border: 'none',
              background: '#0284c7',
              color: '#ffffff',
              cursor: 'pointer',
            }}
          >
            {copied ? 'Đã sao chép liên kết' : 'Sao chép liên kết'}
          </button>

          <button
            type="button"
            onClick={handleDownloadPng}
            disabled={!qrReady}
            style={{
              padding: '6px 12px',
              fontSize: '12px',
              fontWeight: 600,
              borderRadius: '8px',
              border: '1px solid #cbd5e1',
              background: '#ffffff',
              color: '#334155',
              cursor: qrReady ? 'pointer' : 'not-allowed',
            }}
          >
            Tải mã QR (PNG)
          </button>
        </div>
      </div>
    </section>
  )
}


function App() {
  const [selectedRole, setSelectedRole] = useState(null) // 'teacher' | 'leader' | 'member'
  const [showBulletinPage, setShowBulletinPage] = useState(false)
  const [teacherAuthMode, setTeacherAuthMode] = useState('login') // 'login' | 'register'
  const [openClassesAfterLogin, setOpenClassesAfterLogin] = useState(false)
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false)
  const [recoveryMessage, setRecoveryMessage] = useState('')

  const [showLeaderPasswordBox, setShowLeaderPasswordBox] = useState(false)
  const [leaderNewPassword, setLeaderNewPassword] = useState('')
  const [leaderConfirmPassword, setLeaderConfirmPassword] = useState('')
  const [isUpdatingLeaderPassword, setIsUpdatingLeaderPassword] = useState(false)
  const [leaderPasswordNotice, setLeaderPasswordNotice] = useState('')

  const [loginError, setLoginError] = useState('')
  const [authNotice, setAuthNotice] = useState('')
  const [isLoggingIn, setIsLoggingIn] = useState(false)
  const [isCheckingSession, setIsCheckingSession] = useState(true)
  const [loggedInUser, setLoggedInUser] = useState(null)

  const [sharedClassInfo, setSharedClassInfo] = useState(null)
  const [classCodeInput, setClassCodeInput] = useState('')
  const [classLookupError, setClassLookupError] = useState('')
  const [isLookingUpClass, setIsLookingUpClass] = useState(false)

  const [memberSession, setMemberSession] = useState(null)
  const [memberClassCode, setMemberClassCode] = useState('')
  const [memberStudents, setMemberStudents] = useState([])
  const [isLoadingMemberStudents, setIsLoadingMemberStudents] = useState(false)
  const [memberGroup, setMemberGroup] = useState(1)
  const [memberStudentId, setMemberStudentId] = useState('')
  const [memberPassword, setMemberPassword] = useState('')
  const [isRefreshingMember, setIsRefreshingMember] = useState(false)

  const [activeClassInfo, setActiveClassInfo] = useState({
    name: '',
    school_year: '2026-2027',
    groups_count: 4,
    class_code: '',
    banner_url: '',
  })

  async function resolveClassByCode(code, saveToStorage = true) {
    const cleanCode = String(code || '').trim().toUpperCase()
    if (!cleanCode) return null

    setIsLookingUpClass(true)
    setClassLookupError('')
    try {
      const { data, error } = await supabase.rpc('get_class_by_code_public', {
        p_class_code: cleanCode,
      })

      if (error || !data || !data.ok) {
        setClassLookupError(data?.error || 'Mã lớp không tồn tại. Vui lòng kiểm tra lại.')
        return null
      }

      const info = data.class_info
      setSharedClassInfo(info)
      setClassCodeInput(info.class_code)
      if (saveToStorage) {
        try {
          localStorage.setItem(SAVED_CLASS_CODE_KEY, info.class_code)
        } catch {
          // Bỏ qua nếu trình duyệt chặn localStorage
        }
      }
      return info
    } catch {
      setClassLookupError('Không kiểm tra được mã lớp lúc này.')
      return null
    } finally {
      setIsLookingUpClass(false)
    }
  }

  async function handleOpenBulletin() {
    setLoginError('')
    setClassLookupError('')
    const codeToUse = (sharedClassInfo?.class_code || classCodeInput || '').trim().toUpperCase()
    if (!codeToUse) {
      setClassLookupError('Vui lòng nhập Mã lớp (VD: 756B46) rồi bấm "Vào lớp" trước khi mở Bảng tin.')
      return
    }
    const info = sharedClassInfo?.class_code === codeToUse ? sharedClassInfo : await resolveClassByCode(codeToUse, true)
    if (info) {
      setShowBulletinPage(true)
    }
  }

  useEffect(() => {
    let isMounted = true

    const params = new URLSearchParams(window.location.search)
    const urlCode = params.get('lop') || params.get('code') || ''
    let savedCode = ''
    try {
      savedCode = localStorage.getItem(SAVED_CLASS_CODE_KEY) || ''
    } catch {
      savedCode = ''
    }

    const initialCode = (urlCode || savedCode).trim().toUpperCase()
    if (initialCode) {
      setClassCodeInput(initialCode)
      resolveClassByCode(initialCode, true)
    }

    async function checkCurrentSession() {
      try {
        const { data: { session } } = await supabase.auth.getSession()

        if (session?.user) {
          const profile = await fetchCurrentUserProfile(session.user)

          if (profile && profile.is_active === true) {
            if (isMounted) {
              const displayName =
                profile.full_name?.trim() ||
                session.user.user_metadata?.full_name?.trim() ||
                session.user.email

              setLoggedInUser({
                id: session.user.id,
                email: session.user.email,
                role: profile.role,
                fullName: displayName,
              })
            }
          } else {
            await supabase.auth.signOut()
          }
        }
      } catch {
        // Bỏ qua lỗi mạng khi kiểm tra phiên ban đầu
      } finally {
        if (isMounted) {
          setIsCheckingSession(false)
        }
      }
    }

    checkCurrentSession()

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true)
        setRecoveryMessage('')
        setSelectedRole(null)
      }
    })

    return () => {
      isMounted = false
      subscription.unsubscribe()
    }
  }, [])

  async function loadStudentsForMemberCode(rawCode) {
    const cleanCode = String(rawCode || '').trim().toUpperCase()
    setMemberClassCode(cleanCode)
    setLoginError('')

    if (!cleanCode) {
      setMemberStudents([])
      setMemberStudentId('')
      return
    }

    setIsLoadingMemberStudents(true)
    try {
      const clsInfo = await resolveClassByCode(cleanCode, true)
      if (!clsInfo) {
        setMemberStudents([])
        setMemberStudentId('')
        setLoginError('Không tìm thấy lớp học với mã này. Hãy hỏi lại Giáo viên chủ nhiệm.')
        return
      }

      const { data, error } = await supabase.rpc('get_class_students_by_code_public', {
        p_class_code: cleanCode,
      })
      if (error) throw error

      const list = data || []
      setMemberStudents(list)

      const firstGroupWithStudents = list.length > 0 ? list[0].group_number : 1
      setMemberGroup(firstGroupWithStudents)

      const studentsInFirstGroup = list.filter((s) => s.group_number === firstGroupWithStudents)
      setMemberStudentId(studentsInFirstGroup.length > 0 ? String(studentsInFirstGroup[0].id) : '')
    } catch {
      setMemberStudents([])
      setMemberStudentId('')
      setLoginError('Không tải được danh sách học sinh. Vui lòng thử lại.')
    } finally {
      setIsLoadingMemberStudents(false)
    }
  }

  async function handleOpenMemberPortal() {
    setLoginError('')
    setAuthNotice('')
    setOpenClassesAfterLogin(false)
    setMemberPassword('')
    setSelectedRole('member')

    const codeToUse = (sharedClassInfo?.class_code || classCodeInput || '').trim().toUpperCase()
    if (codeToUse) {
      await loadStudentsForMemberCode(codeToUse)
    } else {
      setMemberClassCode('')
      setMemberStudents([])
      setMemberStudentId('')
    }
  }

  function handleChangeMemberGroup(newGroupNum) {
    const groupNum = Number(newGroupNum)
    setMemberGroup(groupNum)
    const inGroup = memberStudents.filter((s) => s.group_number === groupNum)
    setMemberStudentId(inGroup.length > 0 ? String(inGroup[0].id) : '')
    setLoginError('')
  }

  async function handleMemberLogin(event) {
    event.preventDefault()
    setLoginError('')

    const cleanCode = memberClassCode.trim().toUpperCase()
    if (!cleanCode) {
      setLoginError('Vui lòng nhập Mã lớp do Giáo viên chủ nhiệm cung cấp.')
      return
    }
    if (!memberStudentId) {
      setLoginError('Vui lòng bấm tải danh sách lớp, chọn Tổ và Họ tên của em.')
      return
    }
    if (!memberPassword.trim()) {
      setLoginError('Vui lòng nhập mật khẩu chung do Giáo viên cấp.')
      return
    }

    setIsLoggingIn(true)
    try {
      const { data, error } = await supabase.rpc('get_member_score_report_by_code', {
        p_class_code: cleanCode,
        p_student_id: Number(memberStudentId),
        p_password: memberPassword.trim(),
      })

      if (error) throw error
      if (!data || !data.ok) {
        setLoginError(data?.error || 'Mật khẩu chung hoặc Mã lớp không chính xác.')
        return
      }

      setMemberSession({
        student: data.student,
        classInfo: {
          ...data.class_info,
          banner_url: data.class_info?.banner_url || sharedClassInfo?.banner_url || '',
        },
        logs: data.logs || [],
        password: memberPassword.trim(),
        classCode: cleanCode,
      })
      setSelectedRole(null)
      setMemberPassword('')
    } catch {
      setLoginError('Không thể đăng nhập lúc này. Vui lòng thử lại.')
    } finally {
      setIsLoggingIn(false)
    }
  }

  async function handleRefreshMemberScore() {
    if (!memberSession) return
    setIsRefreshingMember(true)
    try {
      const { data, error } = await supabase.rpc('get_member_score_report_by_code', {
        p_class_code: memberSession.classCode,
        p_student_id: Number(memberSession.student.id),
        p_password: memberSession.password,
      })

      if (error) throw error
      if (!data || !data.ok) {
        alert('Mật khẩu chung đã được Giáo viên thay đổi. Vui lòng đăng nhập lại.')
        setMemberSession(null)
        return
      }

      setMemberSession((prev) => ({
        ...prev,
        student: data.student,
        classInfo: {
          ...data.class_info,
          banner_url: data.class_info?.banner_url || prev?.classInfo?.banner_url || '',
        },
        logs: data.logs || [],
      }))
    } catch {
      alert('Không tải lại được điểm lúc này. Vui lòng thử lại.')
    } finally {
      setIsRefreshingMember(false)
    }
  }

  function handleMemberLogout() {
    setMemberSession(null)
    setMemberPassword('')
    setLoginError('')
  }

  async function handleChangeLeaderPassword(e) {
    e.preventDefault()
    setLeaderPasswordNotice('')

    if (leaderNewPassword.length < 6) {
      setLeaderPasswordNotice('Mật khẩu mới phải có ít nhất 6 ký tự.')
      return
    }
    if (leaderNewPassword !== leaderConfirmPassword) {
      setLeaderPasswordNotice('Hai mật khẩu mới chưa trùng khớp.')
      return
    }

    setIsUpdatingLeaderPassword(true)
    try {
      const { error } = await supabase.auth.updateUser({
        password: leaderNewPassword,
      })
      if (error) throw error

      setLeaderNewPassword('')
      setLeaderConfirmPassword('')
      setShowLeaderPasswordBox(false)
      setLeaderPasswordNotice('✅ Đã đổi mật khẩu tài khoản Ban cán sự thành công!')
    } catch (err) {
      setLeaderPasswordNotice('Không thể đổi mật khẩu: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsUpdatingLeaderPassword(false)
    }
  }

  async function handleTeacherRegister(event) {
    event.preventDefault()
    setLoginError('')
    setAuthNotice('')

    const form = event.currentTarget
    const fullName = form.elements.namedItem('regFullName').value.trim()
    const email = form.elements.namedItem('regEmail').value.trim().toLowerCase()
    const password = form.elements.namedItem('regPassword').value
    const confirmPassword = form.elements.namedItem('regConfirmPassword').value

    if (!fullName) {
      setLoginError('Vui lòng nhập Họ và tên Giáo viên.')
      return
    }
    if (!email.includes('@')) {
      setLoginError('Vui lòng nhập địa chỉ Email hợp lệ.')
      return
    }
    if (password.length < 6) {
      setLoginError('Mật khẩu phải có ít nhất 6 ký tự.')
      return
    }
    if (password !== confirmPassword) {
      setLoginError('Hai mật khẩu nhập chưa trùng khớp.')
      return
    }

    setIsLoggingIn(true)
    try {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            full_name: fullName,
            role: 'ADMIN',
          },
        },
      })

      if (error) {
        if (error.message?.toLowerCase().includes('already registered')) {
          setLoginError('Email này đã được đăng ký. Hãy chuyển sang tab "Đăng nhập".')
        } else {
          setLoginError('Không thể đăng ký: ' + error.message)
        }
        return
      }

      if (data?.session && data?.user) {
        await supabase.from('profiles').upsert(
          {
            id: data.user.id,
            full_name: fullName,
            email,
            role: 'ADMIN',
            is_active: true,
          },
          { onConflict: 'id' }
        )
        await supabase.rpc('seed_default_criteria_for_teacher', {
          p_teacher_id: data.user.id,
        })

        setLoggedInUser({
          id: data.user.id,
          email: data.user.email,
          role: 'ADMIN',
          fullName,
        })
        setOpenClassesAfterLogin(true)
        setSelectedRole(null)
      } else {
        setAuthNotice(
          'Đăng ký thành công! Vui lòng kiểm tra hộp thư Email để xác nhận tài khoản rồi đăng nhập.'
        )
        setTeacherAuthMode('login')
      }
    } catch {
      setLoginError('Đăng ký gặp lỗi. Vui lòng thử lại.')
    } finally {
      setIsLoggingIn(false)
    }
  }

  async function handleLogin(event) {
    event.preventDefault()
    setLoginError('')
    setAuthNotice('')
    setIsLoggingIn(true)

    const form = event.currentTarget
    const rawIdentifier = form.elements.namedItem('email').value.trim()
    const password = form.elements.namedItem('password').value
    const leaderClassCode =
      selectedRole === 'leader'
        ? String(form.elements.namedItem('leaderClassCode')?.value || '')
            .trim()
            .toUpperCase()
        : ''

    try {
      let authResponse = null

      if (selectedRole === 'teacher') {
        const loginEmail = rawIdentifier.includes('@')
          ? rawIdentifier.toLowerCase()
          : `${slugifyName(rawIdentifier)}@lophoc.vn`

        authResponse = await supabase.auth.signInWithPassword({
          email: loginEmail,
          password,
        })
      } else {
        if (rawIdentifier.includes('@')) {
          authResponse = await supabase.auth.signInWithPassword({
            email: rawIdentifier.toLowerCase(),
            password,
          })
        } else {
          const slug = slugifyName(rawIdentifier)
          const codeSlug = leaderClassCode.toLowerCase().replace(/[^a-z0-9]/g, '')

          if (codeSlug) {
            authResponse = await supabase.auth.signInWithPassword({
              email: `${slug}.${codeSlug}@lophoc.vn`,
              password,
            })
          }

          if (!authResponse || authResponse.error) {
            authResponse = await supabase.auth.signInWithPassword({
              email: `${slug}@lophoc.vn`,
              password,
            })
          }
        }
      }

      const { data, error } = authResponse || {}
      if (error || !data?.user) {
        setLoginError(
          selectedRole === 'teacher'
            ? 'Email hoặc mật khẩu Giáo viên không chính xác.'
            : 'Mã lớp, Họ tên Tổ trưởng hoặc mật khẩu không chính xác.'
        )
        return
      }

      const profile = await fetchCurrentUserProfile(data.user)
      const requiredRole = selectedRole === 'teacher' ? 'ADMIN' : 'GROUP_LEADER'

      if (!profile || profile.is_active !== true || profile.role !== requiredRole) {
        await supabase.auth.signOut()
        setLoginError('Tài khoản không có quyền truy cập cổng này.')
        return
      }

      if (selectedRole === 'teacher') {
        await supabase.rpc('seed_default_criteria_for_teacher', {
          p_teacher_id: data.user.id,
        })
      }

      if (selectedRole === 'leader' && leaderClassCode) {
        await resolveClassByCode(leaderClassCode, true)
      }

      const displayName =
        profile.full_name?.trim() ||
        data.user.user_metadata?.full_name?.trim() ||
        data.user.email

      setLoggedInUser({
        id: data.user.id,
        email: data.user.email,
        role: profile.role,
        fullName: displayName,
      })
      setShowLeaderPasswordBox(false)
      setLeaderPasswordNotice('')
      setSelectedRole(null)
    } catch {
      setLoginError('Đăng nhập gặp lỗi. Vui lòng thử lại.')
    } finally {
      setIsLoggingIn(false)
    }
  }

  async function handleLogout() {
    const { error } = await supabase.auth.signOut()
    if (error) {
      alert('Đăng xuất chưa thành công. Vui lòng thử lại.')
      return
    }
    setLoggedInUser(null)
    setSelectedRole(null)
    setOpenClassesAfterLogin(false)
    setShowLeaderPasswordBox(false)
    setLeaderPasswordNotice('')
    setLoginError('')
    setAuthNotice('')
  }

  async function handleResetPassword(event) {
    event.preventDefault()
    setRecoveryMessage('')

    const form = event.currentTarget
    const newPassword = form.elements.namedItem('newPassword').value
    const confirmPassword = form.elements.namedItem('confirmPassword').value

    if (newPassword.length < 8) {
      setRecoveryMessage('Mật khẩu phải có ít nhất 8 ký tự.')
      return
    }

    if (newPassword !== confirmPassword) {
      setRecoveryMessage('Hai mật khẩu chưa trùng khớp.')
      return
    }

    const { error } = await supabase.auth.updateUser({
      password: newPassword,
    })

    if (error) {
      setRecoveryMessage('Không thể đổi mật khẩu. Vui lòng mở lại liên kết khôi phục hợp lệ.')
      return
    }

    setRecoveryMessage('Đổi mật khẩu thành công!')
    setIsPasswordRecovery(false)
    await supabase.auth.signOut()
    setLoggedInUser(null)
  }

  const studentsInSelectedGroup = memberStudents.filter(
    (s) => s.group_number === Number(memberGroup)
  )

  // Chỉ áp dụng hình nền riêng của lớp đang mở; trang chung ngoài cùng (chưa chọn lớp) giữ nguyên màu xanh mặc định
  const currentBannerUrl =
    loggedInUser?.role === 'ADMIN'
      ? activeClassInfo.banner_url || ''
      : memberSession?.classInfo?.banner_url || sharedClassInfo?.banner_url || ''

  const headerBannerStyle = currentBannerUrl
    ? {
        backgroundImage: `linear-gradient(rgba(15, 23, 42, 0.45), rgba(15, 23, 42, 0.55)), url(${currentBannerUrl})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
        backgroundRepeat: 'no-repeat',
      }
    : undefined

  return (
    <div className="app">
      <header className="header" style={headerBannerStyle}>
        <div className="school-icon">🏫</div>
        <h1>LỚP HỌC HẠNH PHÚC</h1>
        <p>Yêu thương – Tôn trọng – Trách nhiệm</p>
      </header>

      <main className="main">
        {isPasswordRecovery && (
          <div className="login-modal">
            <div className="login-box">
              <h2>Đặt lại mật khẩu</h2>
              <p>Vui lòng nhập mật khẩu mới cho tài khoản.</p>

              <form onSubmit={handleResetPassword} className="login-form">
                <label htmlFor="new-password">Mật khẩu mới</label>
                <input
                  id="new-password"
                  name="newPassword"
                  type="password"
                  placeholder="Nhập mật khẩu mới"
                  autoComplete="new-password"
                  minLength={8}
                  required
                />

                <label htmlFor="confirm-password">Xác nhận mật khẩu</label>
                <input
                  id="confirm-password"
                  name="confirmPassword"
                  type="password"
                  placeholder="Nhập lại mật khẩu mới"
                  autoComplete="new-password"
                  minLength={8}
                  required
                />

                {recoveryMessage && <p role="status">{recoveryMessage}</p>}

                <button className="back-button" type="submit">
                  Lưu mật khẩu mới
                </button>
              </form>
            </div>
          </div>
        )}

        {isCheckingSession ? (
          <div className="loading-box">
            <p>Đang tải dữ liệu lớp học...</p>
          </div>
        ) : loggedInUser ? (
          <div className="dashboard">
            <div className="dashboard-bar">
              <div className="user-badge">
                <strong>
                  {loggedInUser.role === 'ADMIN' ? '👩‍🏫 Giáo viên chủ nhiệm' : '👨‍🎓 Ban cán sự lớp'}
                </strong>
                <span>
                  {loggedInUser.fullName}
                  {activeClassInfo.name
                    ? ` · Lớp ${activeClassInfo.name} (${activeClassInfo.school_year})`
                    : sharedClassInfo?.name
                    ? ` · Lớp ${sharedClassInfo.name} (${sharedClassInfo.school_year})`
                    : ''}
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                {loggedInUser.role !== 'ADMIN' && (
                  <button
                    type="button"
                    className="nav-back-btn"
                    onClick={() => {
                      setShowLeaderPasswordBox((prev) => !prev)
                      setLeaderPasswordNotice('')
                    }}
                  >
                    🔐 Đổi mật khẩu
                  </button>
                )}
                <button type="button" className="logout-button" onClick={handleLogout}>
                  Đăng xuất
                </button>
              </div>
            </div>

            {loggedInUser.role !== 'ADMIN' && leaderPasswordNotice && (
              <div
                style={{
                  marginBottom: '14px',
                  padding: '10px 14px',
                  borderRadius: '10px',
                  fontSize: '13.5px',
                  fontWeight: 600,
                  background: leaderPasswordNotice.startsWith('✅') ? '#f0fdf4' : '#fef2f2',
                  color: leaderPasswordNotice.startsWith('✅') ? '#15803d' : '#b91c1c',
                  border: leaderPasswordNotice.startsWith('✅')
                    ? '1px solid #bbf7d0'
                    : '1px solid #fecaca',
                }}
              >
                {leaderPasswordNotice}
              </div>
            )}

            {loggedInUser.role !== 'ADMIN' && showLeaderPasswordBox && (
              <div className="panel" style={{ marginBottom: '16px', borderLeft: '4px solid #0284c7' }}>
                <div style={{ fontWeight: 700, marginBottom: '10px', color: '#0f172a' }}>
                  🔐 Đổi mật khẩu tài khoản Ban cán sự của {loggedInUser.fullName}
                </div>
                <form onSubmit={handleChangeLeaderPassword} className="inline-form">
                  <input
                    type="password"
                    placeholder="Mật khẩu mới (>= 6 ký tự) *"
                    value={leaderNewPassword}
                    onChange={(e) => setLeaderNewPassword(e.target.value)}
                    minLength={6}
                    required
                  />
                  <input
                    type="password"
                    placeholder="Nhập lại mật khẩu mới *"
                    value={leaderConfirmPassword}
                    onChange={(e) => setLeaderConfirmPassword(e.target.value)}
                    minLength={6}
                    required
                  />
                  <button type="submit" className="primary-btn" disabled={isUpdatingLeaderPassword}>
                    {isUpdatingLeaderPassword ? 'Đang lưu...' : '💾 Lưu mật khẩu mới'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowLeaderPasswordBox(false)
                      setLeaderNewPassword('')
                      setLeaderConfirmPassword('')
                    }}
                    style={{
                      padding: '10px 14px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      background: '#ffffff',
                      cursor: 'pointer',
                    }}
                  >
                    Hủy
                  </button>
                </form>
              </div>
            )}

            {loggedInUser.role === 'ADMIN' ? (
              <TeacherDashboard
                currentUser={loggedInUser}
                initialTab={openClassesAfterLogin ? 'classes' : 'home'}
                onActiveClassChange={(cls) => {
                  if (!cls) {
                    setActiveClassInfo({
                      name: '',
                      school_year: '2026-2027',
                      groups_count: 4,
                      class_code: '',
                      banner_url: '',
                    })
                    return
                  }
                  setActiveClassInfo({
                    id: cls.id,
                    name: cls.name || '',
                    school_year: cls.school_year || '2026-2027',
                    groups_count: cls.groups_count || 4,
                    class_code: cls.class_code || '',
                    banner_url: cls.banner_url || '',
                  })
                  if (sharedClassInfo && sharedClassInfo.class_code === cls.class_code) {
                    setSharedClassInfo((prev) => (prev ? { ...prev, banner_url: cls.banner_url || '' } : prev))
                  }
                }}
              />
            ) : (
              <LeaderDashboard currentUser={loggedInUser} />
            )}
          </div>
        ) : memberSession ? (
          <div className="dashboard">
            <div className="dashboard-bar">
              <div className="user-badge">
                <strong>🎒 Thành viên lớp · Tổ {memberSession.student.group_number}</strong>
                <span>
                  {memberSession.student.full_name} · Lớp {memberSession.classInfo.name} (
                  {memberSession.classInfo.school_year})
                </span>
              </div>
              <button type="button" className="logout-button" onClick={handleMemberLogout}>
                Đăng xuất
              </button>
            </div>

            <MemberDashboard
              memberData={memberSession}
              onRefresh={handleRefreshMemberScore}
              isRefreshing={isRefreshingMember}
              onPasswordChanged={(newPwd) =>
                setMemberSession((prev) => (prev ? { ...prev, password: newPwd } : prev))
              }
            />
          </div>
        ) : showBulletinPage ? (
          <div className="dashboard">
            <ClassBulletinView
              classInfo={sharedClassInfo}
              onBack={() => setShowBulletinPage(false)}
            />
          </div>
        ) : (
          <>
            {sharedClassInfo ? (
              <div className="class-info">
                <span>📚 Năm học: {sharedClassInfo.school_year}</span>
                <span>🎓 Lớp: {sharedClassInfo.name}</span>
                <span>👩‍🏫 GVCN: {sharedClassInfo.teacher_name}</span>
                <span>🔑 Mã lớp: {sharedClassInfo.class_code}</span>
                <button
                  type="button"
                  onClick={() => {
                    setSharedClassInfo(null)
                    setClassCodeInput('')
                    setClassLookupError('')
                    try {
                      localStorage.removeItem(SAVED_CLASS_CODE_KEY)
                    } catch {
                      // Bỏ qua
                    }
                  }}
                  style={{
                    border: '1px solid #cbd5e1',
                    background: '#ffffff',
                    color: '#334155',
                    borderRadius: '999px',
                    padding: '6px 14px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    fontSize: '13px',
                  }}
                >
                  Đổi lớp khác
                </button>
              </div>
            ) : (
              <div
                className="class-info"
                style={{ flexDirection: 'column', gap: '10px', padding: '14px 20px' }}
              >
                <span style={{ fontWeight: 600 }}>
                  🌐 Nền tảng quản lý thi đua &amp; rèn luyện dành cho Giáo viên chủ nhiệm và Học sinh
                </span>
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                  }}
                >
                  <input
                    type="text"
                    placeholder="Nhập Mã lớp (nếu là HS / Tổ trưởng)"
                    value={classCodeInput}
                    onChange={(e) => {
                      setClassCodeInput(e.target.value.toUpperCase())
                      setClassLookupError('')
                    }}
                    style={{
                      padding: '8px 12px',
                      borderRadius: '999px',
                      border: '1px solid #cbd5e1',
                      fontSize: '14px',
                      width: '240px',
                      textAlign: 'center',
                      fontWeight: 600,
                    }}
                  />
                  <button
                    type="button"
                    disabled={isLookingUpClass || !classCodeInput.trim()}
                    onClick={() => resolveClassByCode(classCodeInput, true)}
                    style={{
                      border: '1px solid #0284c7',
                      background: '#e0f2fe',
                      color: '#0369a1',
                      borderRadius: '999px',
                      padding: '8px 16px',
                      fontWeight: 600,
                      cursor: 'pointer',
                      fontSize: '14px',
                    }}
                  >
                    {isLookingUpClass ? 'Đang tìm...' : '🔍 Vào lớp'}
                  </button>
                </div>
                {classLookupError && (
                  <small style={{ color: '#b91c1c', fontWeight: 600 }}>{classLookupError}</small>
                )}
              </div>
            )}

            <h2>Chào mừng đến với lớp học của chúng ta!</h2>
            <p className="subtitle">Vui lòng lựa chọn cổng đăng nhập</p>

            <div className="login-options">
              <button
                className="login-card teacher"
                onClick={() => {
                  setLoginError('')
                  setAuthNotice('')
                  setTeacherAuthMode('login')
                  setOpenClassesAfterLogin(false)
                  setSelectedRole('teacher')
                }}
              >
                <span className="role-icon">👩‍🏫</span>
                <strong>GIÁO VIÊN</strong>
                <small>Đăng nhập hoặc Đăng ký tạo lớp riêng</small>
                <span className="login-arrow">Đăng nhập / Đăng ký →</span>
              </button>

              <button
                className="login-card leader"
                onClick={() => {
                  setLoginError('')
                  setAuthNotice('')
                  setOpenClassesAfterLogin(false)
                  setSelectedRole('leader')
                }}
              >
                <span className="role-icon">👨‍🎓</span>
                <strong>BAN CÁN SỰ</strong>
                <small>Chấm điểm rèn luyện theo phân công</small>
                <span className="login-arrow">Đăng nhập →</span>
              </button>

              <button className="login-card member" onClick={handleOpenMemberPortal}>
                <span className="role-icon">🎒</span>
                <strong>THÀNH VIÊN</strong>
                <small>Xem điểm rèn luyện cá nhân (chỉ xem)</small>
                <span
                  className="login-arrow"
                  style={{ background: '#d97706', color: '#ffffff' }}
                >
                  Xem điểm →
                </span>
              </button>

              <button
                type="button"
                className="login-card bulletin"
                onClick={handleOpenBulletin}
                style={{ borderColor: '#99f6e4' }}
              >
                <span className="role-icon">📰</span>
                <strong>BẢNG TIN CỦA LỚP</strong>
                <small>Thông báo, ảnh/video hoạt động &amp; vinh danh</small>
                <span
                  className="login-arrow"
                  style={{ background: '#0f766e', color: '#ffffff' }}
                >
                  Xem bảng tin →
                </span>
              </button>
            </div>
            {sharedClassInfo ? (
             <ClassShareQrCard classInfo={sharedClassInfo} />
            ) : (
             <AppShareQrCard />
            )}

            {selectedRole === 'teacher' && (
              <div className="login-modal">
                <div className="login-box">
                  <button
                    className="close-button"
                    onClick={() => {
                      setSelectedRole(null)
                      setOpenClassesAfterLogin(false)
                      setLoginError('')
                      setAuthNotice('')
                    }}
                    aria-label="Đóng"
                  >
                    ×
                  </button>

                  <div
                    style={{
                      display: 'flex',
                      gap: '8px',
                      marginBottom: '14px',
                      background: '#f1f5f9',
                      padding: '4px',
                      borderRadius: '10px',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setTeacherAuthMode('login')
                        setLoginError('')
                        setAuthNotice('')
                      }}
                      style={{
                        flex: 1,
                        padding: '8px 10px',
                        borderRadius: '8px',
                        border: 'none',
                        fontWeight: 700,
                        cursor: 'pointer',
                        background: teacherAuthMode === 'login' ? '#0f766e' : 'transparent',
                        color: teacherAuthMode === 'login' ? '#ffffff' : '#334155',
                      }}
                    >
                      Đăng nhập
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTeacherAuthMode('register')
                        setLoginError('')
                        setAuthNotice('')
                      }}
                      style={{
                        flex: 1,
                        padding: '8px 10px',
                        borderRadius: '8px',
                        border: 'none',
                        fontWeight: 700,
                        cursor: 'pointer',
                        background: teacherAuthMode === 'register' ? '#0f766e' : 'transparent',
                        color: teacherAuthMode === 'register' ? '#ffffff' : '#334155',
                      }}
                    >
                      Đăng ký tài khoản mới
                    </button>
                  </div>

                  {teacherAuthMode === 'login' ? (
                    <>
                      <h2>👩‍🏫 Đăng nhập Giáo viên</h2>
                      {authNotice && (
                        <p
                          style={{
                            fontSize: '14px',
                            color: '#15803d',
                            background: '#f0fdf4',
                            padding: '8px 10px',
                            borderRadius: '8px',
                          }}
                        >
                          {authNotice}
                        </p>
                      )}

                      <form onSubmit={handleLogin} className="login-form">
                        <label htmlFor="login-email">Email Giáo viên</label>
                        <input
                          id="login-email"
                          name="email"
                          type="text"
                          placeholder="Nhập địa chỉ Email của bạn"
                          required
                        />

                        <label htmlFor="login-password">Mật khẩu</label>
                        <input
                          id="login-password"
                          name="password"
                          type="password"
                          placeholder="Nhập mật khẩu"
                          required
                        />

                        {loginError && (
                          <p role="alert" className="login-error">
                            {loginError}
                          </p>
                        )}

                        <button
                          className="back-button"
                          type="submit"
                          disabled={isLoggingIn}
                        >
                          {isLoggingIn ? 'Đang đăng nhập...' : 'Đăng nhập'}
                        </button>
                      </form>
                    </>
                  ) : (
                    <>
                      <h2>✨ Đăng ký Giáo viên chủ nhiệm</h2>
                      <p style={{ fontSize: '13px', color: '#475569', marginTop: '-4px' }}>
                        Tạo tài khoản riêng để tự tạo lớp, nhập học sinh và quản lý thi đua độc lập.
                      </p>

                      <form onSubmit={handleTeacherRegister} className="login-form">
                        <label htmlFor="reg-fullname">Họ và tên Giáo viên *</label>
                        <input
                          id="reg-fullname"
                          name="regFullName"
                          type="text"
                          placeholder="VD: Nguyễn Thị Minh Anh"
                          required
                        />

                        <label htmlFor="reg-email">Email đăng nhập *</label>
                        <input
                          id="reg-email"
                          name="regEmail"
                          type="email"
                          placeholder="VD: minhanh.gv@gmail.com"
                          required
                        />

                        <label htmlFor="reg-password">Mật khẩu (từ 6 ký tự trở lên) *</label>
                        <input
                          id="reg-password"
                          name="regPassword"
                          type="password"
                          placeholder="Tạo mật khẩu đăng nhập"
                          minLength={6}
                          required
                        />

                        <label htmlFor="reg-confirm">Nhập lại mật khẩu *</label>
                        <input
                          id="reg-confirm"
                          name="regConfirmPassword"
                          type="password"
                          placeholder="Nhập lại mật khẩu vừa tạo"
                          minLength={6}
                          required
                        />

                        {loginError && (
                          <p role="alert" className="login-error">
                            {loginError}
                          </p>
                        )}

                        <button
                          className="back-button"
                          type="submit"
                          disabled={isLoggingIn}
                        >
                          {isLoggingIn ? 'Đang tạo tài khoản...' : 'Tạo tài khoản & Bắt đầu'}
                        </button>
                      </form>
                    </>
                  )}

                  <button
                    className="back-button secondary"
                    onClick={() => {
                      setSelectedRole(null)
                      setOpenClassesAfterLogin(false)
                      setLoginError('')
                      setAuthNotice('')
                    }}
                  >
                    Quay lại
                  </button>
                </div>
              </div>
            )}

            {selectedRole === 'leader' && (
              <div className="login-modal">
                <div className="login-box">
                  <button
                    className="close-button"
                    onClick={() => {
                      setSelectedRole(null)
                      setLoginError('')
                    }}
                    aria-label="Đóng"
                  >
                    ×
                  </button>

                  <h2>👨‍🎓 Đăng nhập Ban cán sự</h2>

                  <form onSubmit={handleLogin} className="login-form">
                    <label htmlFor="leader-class-code">1. Mã lớp (do GVCN cấp)</label>
                    <input
                      id="leader-class-code"
                      name="leaderClassCode"
                      type="text"
                      defaultValue={sharedClassInfo?.class_code || classCodeInput}
                      placeholder="VD: 75A9K2"
                      style={{ textTransform: 'uppercase', fontWeight: 600 }}
                      required
                    />

                    <label htmlFor="login-email">2. Họ và tên Tổ trưởng</label>
                    <input
                      id="login-email"
                      name="email"
                      type="text"
                      placeholder="Nhập đầy đủ Họ và tên có dấu"
                      required
                    />

                    <label htmlFor="login-password">3. Mật khẩu</label>
                    <input
                      id="login-password"
                      name="password"
                      type="password"
                      placeholder="Nhập mật khẩu được cấp"
                      required
                    />

                    {loginError && (
                      <p role="alert" className="login-error">
                        {loginError}
                      </p>
                    )}

                    <button
                      className="back-button"
                      type="submit"
                      disabled={isLoggingIn}
                    >
                      {isLoggingIn ? 'Đang đăng nhập...' : 'Đăng nhập'}
                    </button>
                  </form>

                  <button
                    className="back-button secondary"
                    onClick={() => {
                      setSelectedRole(null)
                      setLoginError('')
                    }}
                  >
                    Quay lại
                  </button>
                </div>
              </div>
            )}

            {selectedRole === 'member' && (
              <div className="login-modal">
                <div className="login-box">
                  <button
                    className="close-button"
                    onClick={() => {
                      setSelectedRole(null)
                      setLoginError('')
                    }}
                    aria-label="Đóng"
                  >
                    ×
                  </button>

                  <h2>🎒 Đăng nhập Thành viên</h2>
                  <p style={{ fontSize: '14px', color: '#475569', marginTop: '-4px' }}>
                    Nhập Mã lớp, chọn Tổ, chọn tên của em và nhập mật khẩu chung để xem điểm.
                  </p>

                  <form onSubmit={handleMemberLogin} className="login-form">
                    <label htmlFor="member-class-code">1. Mã lớp (do GVCN cung cấp)</label>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <input
                        id="member-class-code"
                        type="text"
                        placeholder="VD: 75A9K2"
                        value={memberClassCode}
                        onChange={(e) => {
                          setMemberClassCode(e.target.value.toUpperCase())
                          setLoginError('')
                        }}
                        style={{ textTransform: 'uppercase', fontWeight: 600, flex: 1 }}
                        required
                      />
                      <button
                        type="button"
                        onClick={() => loadStudentsForMemberCode(memberClassCode)}
                        disabled={isLoadingMemberStudents || !memberClassCode.trim()}
                        style={{
                          padding: '0 14px',
                          borderRadius: '8px',
                          border: '1px solid #0284c7',
                          background: '#e0f2fe',
                          color: '#0369a1',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        {isLoadingMemberStudents ? '...' : 'Tải DS'}
                      </button>
                    </div>

                    <label htmlFor="member-group">2. Chọn Tổ của em</label>
                    <select
                      id="member-group"
                      value={memberGroup}
                      onChange={(e) => handleChangeMemberGroup(e.target.value)}
                      disabled={isLoadingMemberStudents || memberStudents.length === 0}
                      style={{
                        width: '100%',
                        padding: '10px 12px',
                        borderRadius: '8px',
                        border: '1px solid #cbd5e1',
                        fontSize: '15px',
                        background: '#ffffff',
                      }}
                    >
                      {Array.from(
                        { length: sharedClassInfo?.groups_count || 4 },
                        (_, i) => i + 1
                      ).map((num) => (
                        <option key={num} value={num}>
                          Tổ {num}
                        </option>
                      ))}
                    </select>

                    <label htmlFor="member-student">3. Chọn Họ và tên của em</label>
                    <select
                      id="member-student"
                      value={memberStudentId}
                      onChange={(e) => {
                        setMemberStudentId(e.target.value)
                        setLoginError('')
                      }}
                      disabled={isLoadingMemberStudents || studentsInSelectedGroup.length === 0}
                      required
                      style={{
                        width: '100%',
                        padding: '10px 12px',
                        borderRadius: '8px',
                        border: '1px solid #cbd5e1',
                        fontSize: '15px',
                        background: '#ffffff',
                      }}
                    >
                      {isLoadingMemberStudents ? (
                        <option value="">Đang tải danh sách lớp...</option>
                      ) : memberStudents.length === 0 ? (
                        <option value="">Nhập Mã lớp rồi bấm &quot;Tải DS&quot;</option>
                      ) : studentsInSelectedGroup.length === 0 ? (
                        <option value="">Tổ {memberGroup} chưa có học sinh</option>
                      ) : (
                        studentsInSelectedGroup.map((st) => (
                          <option key={st.id} value={st.id}>
                            {st.full_name}
                          </option>
                        ))
                      )}
                    </select>

                    <label htmlFor="member-password">4. Mật khẩu chung của lớp</label>
                    <input
                      id="member-password"
                      type="password"
                      placeholder="Nhập mật khẩu chung do Giáo viên cấp"
                      value={memberPassword}
                      onChange={(e) => setMemberPassword(e.target.value)}
                      required
                    />

                    {loginError && (
                      <p role="alert" className="login-error">
                        {loginError}
                      </p>
                    )}

                    <button
                      className="back-button"
                      type="submit"
                      disabled={isLoggingIn || isLoadingMemberStudents || !memberStudentId}
                    >
                      {isLoggingIn ? 'Đang kiểm tra...' : 'Vào xem điểm'}
                    </button>
                  </form>

                  <button
                    className="back-button secondary"
                    onClick={() => {
                      setSelectedRole(null)
                      setLoginError('')
                    }}
                  >
                    Quay lại
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </main>

      <footer className="footer">
        {(() => {
          const now = new Date()
          const y = now.getFullYear()
          const autoSchoolYear = now.getMonth() >= 7 ? `${y}-${y + 1}` : `${y - 1}-${y}`
          const displayYear = activeClassInfo.school_year || sharedClassInfo?.school_year || autoSchoolYear
          return (
            <>
              <div>LỚP HỌC HẠNH PHÚC © {displayYear}</div>
              <div style={{ fontSize: '12.5px', opacity: 0.88, marginTop: '3px' }}>
                Xây dựng &amp; phát triển: <strong>GV Phan Xuân Thu</strong> – Trường TH&amp;THCS Đại Quang
              </div>
            </>
          )
        })()}
      </footer>
    </div>
  )
}

export default App