import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'

function formatVNDate(ymd) {
  if (!ymd) return ''
  const clean = String(ymd).slice(0, 10)
  const [y, m, d] = clean.split('-')
  return !y || !m || !d ? ymd : `${d}/${m}/${y}`
}

function toLocalYMD(date = new Date()) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export default function MemberDashboard({ classInfo, onBack }) {
  const [resolvedClassInfo, setResolvedClassInfo] = useState(classInfo || null)
  const [students, setStudents] = useState([])
  const [selectedStudentId, setSelectedStudentId] = useState('')
  const [passwordInput, setPasswordInput] = useState('')
  const [isUnlocked, setIsUnlocked] = useState(false)
  const [loadingList, setLoadingList] = useState(true)
  const [isVerifying, setIsVerifying] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  const [scoreLogs, setScoreLogs] = useState([])
  const [attendanceLogs, setAttendanceLogs] = useState([])
  const [criteriaMap, setCriteriaMap] = useState({})
  const [feedbacks, setFeedbacks] = useState([])
  const [leaveRequests, setLeaveRequests] = useState([])

  const [showLeaveForm, setShowLeaveForm] = useState(false)
  const [leaveDate, setLeaveDate] = useState(() => toLocalYMD())
  const [leaveSession, setLeaveSession] = useState('Buổi sáng')
  const [leaveReason, setLeaveReason] = useState('')
  const [isSubmittingLeave, setIsSubmittingLeave] = useState(false)

  const [senderRole, setSenderRole] = useState('Phụ huynh')
  const [feedbackText, setFeedbackText] = useState('')
  const [isSendingFeedback, setIsSendingFeedback] = useState(false)
  const [statusBanner, setStatusBanner] = useState('')

  const [showChangePwdBox, setShowChangePwdBox] = useState(false)
  const [newMemberPwd, setNewMemberPwd] = useState('')
  const [confirmMemberPwd, setConfirmMemberPwd] = useState('')
  const [isChangingPwd, setIsChangingPwd] = useState(false)

  useEffect(() => {
    setResolvedClassInfo((prev) => ({ ...(prev || {}), ...(classInfo || {}) }))
  }, [classInfo])

  useEffect(() => {
    let active = true
    async function loadPublicStudents() {
      setLoadingList(true)
      setErrorMsg('')
      try {
        let currentInfo = classInfo || resolvedClassInfo || {}
        let code = String(currentInfo?.class_code || '').trim()

        if (!code) {
          const { data: activeClassRes } = await supabase.rpc('get_active_class_public')
          const fetchedClass = activeClassRes?.class || activeClassRes || null
          code = String(fetchedClass?.class_code || '').trim()
          if (fetchedClass && active) {
            currentInfo = { ...currentInfo, ...fetchedClass }
            setResolvedClassInfo(currentInfo)
          }
        }

        if (!code) {
          if (active) {
            setErrorMsg('Không tìm thấy mã lớp. Hãy mở link có dạng /?lop=MA_LOP hoặc bấm "← Về trang chọn cổng".')
          }
          return
        }

        const { data, error } = await supabase.rpc('get_class_students_public', {
          p_class_code: code,
        })
        if (error) throw error
        if (!data?.ok) {
          if (active) setErrorMsg(data?.error || 'Không tải được danh sách học sinh.')
          return
        }
        const list = data.students || []
        if (active) {
          setStudents(list)
          if (list.length > 0 && !selectedStudentId) {
            setSelectedStudentId(String(list[0].id))
          }
        }
      } catch (err) {
        if (active) setErrorMsg('Lỗi tải danh sách: ' + (err.message || 'Vui lòng thử lại.'))
      } finally {
        if (active) setLoadingList(false)
      }
    }
    loadPublicStudents()
    return () => {
      active = false
    }
  }, [classInfo?.class_code])

  const effectiveClassInfo = resolvedClassInfo || classInfo || {}
  const effectiveClassCode = String(effectiveClassInfo?.class_code || '').trim()

  async function loadMemberPrivateData(studentId, pwd) {
    const { data, error } = await supabase.rpc('get_student_portal_data', {
      p_class_code: effectiveClassCode,
      p_student_id: Number(studentId),
      p_password: pwd,
    })
    if (error) throw error
    if (!data?.ok) throw new Error(data?.error || 'Mật khẩu chưa đúng.')

    setScoreLogs(data.score_logs || [])
    setAttendanceLogs(data.attendance_logs || [])
    setFeedbacks(data.feedbacks || [])

    const cMap = {}
    for (const c of data.criteria || []) {
      cMap[c.id] = c.criterion_name
    }
    setCriteriaMap(cMap)

    const { data: leaveRes, error: leaveErr } = await supabase.rpc('get_student_leave_requests_member', {
      p_class_code: effectiveClassCode,
      p_student_id: Number(studentId),
      p_password: pwd,
    })
    if (!leaveErr && leaveRes?.ok) {
      setLeaveRequests(leaveRes.requests || [])
    } else {
      setLeaveRequests([])
    }
  }

  async function handleUnlock(e) {
    e.preventDefault()
    if (!selectedStudentId || !passwordInput.trim()) return
    setIsVerifying(true)
    setErrorMsg('')
    setStatusBanner('')
    try {
      await loadMemberPrivateData(selectedStudentId, passwordInput.trim())
      setIsUnlocked(true)
      setShowChangePwdBox(false)
      setNewMemberPwd('')
      setConfirmMemberPwd('')
    } catch (err) {
      setErrorMsg(err.message || 'Không mở khóa được thông tin.')
    } finally {
      setIsVerifying(false)
    }
  }

  async function handleSubmitLeaveRequest(e) {
    e.preventDefault()
    if (!selectedStudentId || !leaveDate || !leaveReason.trim()) return
    setIsSubmittingLeave(true)
    setStatusBanner('')
    setErrorMsg('')
    try {
      const { data, error } = await supabase.rpc('submit_leave_request_member', {
        p_class_code: effectiveClassCode,
        p_student_id: Number(selectedStudentId),
        p_password: passwordInput.trim(),
        p_leave_date: leaveDate,
        p_session_label: leaveSession,
        p_reason: leaveReason.trim(),
      })
      if (error) throw error
      if (!data?.ok) {
        setErrorMsg(data?.error || 'Không gửi được đơn xin phép.')
        return
      }
      if (data.request) {
        setLeaveRequests((prev) => [data.request, ...prev])
      }
      setLeaveReason('')
      setShowLeaveForm(false)
      setStatusBanner(`Đã gửi đơn xin nghỉ (${formatVNDate(leaveDate)} · ${leaveSession}) chờ GVCN duyệt!`)
    } catch (err) {
      setErrorMsg('Lỗi gửi đơn xin phép: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsSubmittingLeave(false)
    }
  }

  async function handleSendFeedback(e) {
    e.preventDefault()
    if (!selectedStudentId || !feedbackText.trim()) return
    setIsSendingFeedback(true)
    setStatusBanner('')
    setErrorMsg('')
    try {
      const { data, error } = await supabase.rpc('submit_member_feedback', {
        p_class_code: effectiveClassCode,
        p_student_id: Number(selectedStudentId),
        p_password: passwordInput.trim(),
        p_sender_role: senderRole,
        p_message: feedbackText.trim(),
      })
      if (error) throw error
      if (!data?.ok) {
        setErrorMsg(data?.error || 'Không gửi được ý kiến.')
        return
      }
      setFeedbackText('')
      setFeedbacks((prev) => (data.feedback ? [data.feedback, ...prev] : prev))
      setStatusBanner('Đã gửi ý kiến tới GVCN thành công!')
    } catch (err) {
      setErrorMsg('Lỗi gửi ý kiến: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsSendingFeedback(false)
    }
  }

  async function handleChangeMemberPassword(e) {
    e.preventDefault()
    setErrorMsg('')
    setStatusBanner('')
    if (newMemberPwd.trim().length < 4) {
      setErrorMsg('Mật khẩu mới phải có ít nhất 4 ký tự.')
      return
    }
    if (newMemberPwd.trim() !== confirmMemberPwd.trim()) {
      setErrorMsg('Hai mật khẩu mới chưa trùng khớp.')
      return
    }
    setIsChangingPwd(true)
    try {
      const { data, error } = await supabase.rpc('change_student_member_password', {
        p_class_code: effectiveClassCode,
        p_student_id: Number(selectedStudentId),
        p_current_password: passwordInput.trim(),
        p_new_password: newMemberPwd.trim(),
      })
      if (error) throw error
      if (!data?.ok) {
        setErrorMsg(data?.error || 'Không đổi được mật khẩu.')
        return
      }
      setPasswordInput(newMemberPwd.trim())
      setNewMemberPwd('')
      setConfirmMemberPwd('')
      setShowChangePwdBox(false)
      setStatusBanner('Đã đổi mật khẩu cá nhân thành công!')
    } catch (err) {
      setErrorMsg('Lỗi đổi mật khẩu: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsChangingPwd(false)
    }
  }

  const selectedStudent = students.find((s) => String(s.id) === String(selectedStudentId)) || null
  const plusPoints = scoreLogs.filter((l) => Number(l.total_points) > 0).reduce((s, l) => s + Number(l.total_points), 0)
  const minusPoints = scoreLogs.filter((l) => Number(l.total_points) < 0).reduce((s, l) => s + Number(l.total_points), 0)
  const totalPoints = plusPoints + minusPoints
  const absentRows = attendanceLogs.filter((a) => a.status === 'P' || a.status === 'K')
  const pCount = absentRows.filter((a) => a.status === 'P').length
  const kCount = absentRows.filter((a) => a.status === 'K').length

  const statusBadgeMap = {
    PENDING: { label: '⏳ Chờ GVCN duyệt', bg: '#fef3c7', color: '#b45309' },
    APPROVED: { label: '✓ Đã duyệt (khớp P)', bg: '#dcfce7', color: '#15803d' },
    REJECTED: { label: '✕ Không duyệt', bg: '#fee2e2', color: '#b91c1c' },
  }

  return (
    <section className="dashboard-content">
      <div className="sub-nav" style={{ marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
        <div>
          <h2 style={{ margin: 0 }}>
            🎒 Cổng Thành viên – Lớp {effectiveClassInfo?.name || ''} ({effectiveClassInfo?.school_year || '2026-2027'})
          </h2>
          <p className="subtitle" style={{ margin: '4px 0 0' }}>
            Xem điểm rèn luyện, chuyên cần, xin phép nghỉ học &amp; trao đổi với GVCN
          </p>
        </div>
        <button type="button" className="nav-back-btn" onClick={onBack}>
          ← Về trang chọn cổng
        </button>
      </div>

      {errorMsg && <div className="status-banner">{errorMsg}</div>}
      {statusBanner && <div className="status-banner">{statusBanner}</div>}

      {!isUnlocked ? (
        <div className="panel" style={{ maxWidth: '480px', margin: '0 auto' }}>
          <h3 style={{ marginTop: 0 }}>🔐 Chọn tên học sinh &amp; nhập mật khẩu</h3>
          {loadingList ? (
            <div style={{ color: '#64748b', padding: '12px 0' }}>Đang tải danh sách học sinh...</div>
          ) : students.length === 0 ? (
            <div style={{ color: '#64748b', padding: '12px 0' }}>
              Chưa có danh sách học sinh để hiển thị.
            </div>
          ) : (
            <form onSubmit={handleUnlock} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <label style={{ fontWeight: 600, fontSize: '14px' }}>Học sinh</label>
              <select
                value={selectedStudentId}
                onChange={(e) => setSelectedStudentId(e.target.value)}
                required
                style={{ padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
              >
                {students.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.full_name} (Tổ {st.group_number})
                  </option>
                ))}
              </select>

              <label style={{ fontWeight: 600, fontSize: '14px' }}>Mật khẩu</label>
              <input
                type="password"
                placeholder="Nhập mật khẩu thành viên..."
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                required
                style={{ padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
              />

              <button type="submit" className="primary-btn" disabled={isVerifying || !selectedStudentId}>
                {isVerifying ? 'Đang kiểm tra...' : '🔓 Mở xem thông tin'}
              </button>
            </form>
          )}
        </div>
      ) : (
        <>
          <div className="panel" style={{ marginBottom: '18px' }}>
            <div className="sub-nav" style={{ flexWrap: 'wrap', gap: '10px' }}>
              <div>
                <h3 style={{ margin: 0 }}>
                  🌟 {selectedStudent?.full_name} · Tổ {selectedStudent?.group_number}
                </h3>
                <div style={{ fontSize: '13.5px', color: '#475569', marginTop: '4px' }}>
                  Tổng điểm: <strong style={{ color: totalPoints >= 0 ? '#15803d' : '#b91c1c' }}>{totalPoints > 0 ? `+${totalPoints}` : totalPoints}đ</strong>{' '}
                  (Cộng +{plusPoints} · Trừ {minusPoints}) · Vắng: <strong style={{ color: '#0369a1' }}>P: {pCount}</strong> · <strong style={{ color: '#b91c1c' }}>K: {kCount}</strong>
                </div>
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="primary-btn"
                  style={{ background: '#0f766e' }}
                  onClick={() => setShowLeaveForm((prev) => !prev)}
                >
                  {showLeaveForm ? '✕ Đóng đơn xin phép' : '📝 Xin phép nghỉ học'}
                </button>
                <button
                  type="button"
                  className="nav-back-btn"
                  onClick={() => setShowChangePwdBox((prev) => !prev)}
                >
                  🔑 Đổi mật khẩu
                </button>
                <button
                  type="button"
                  className="nav-back-btn"
                  onClick={() => {
                    setIsUnlocked(false)
                    setPasswordInput('')
                    setShowLeaveForm(false)
                  }}
                >
                  Đổi HS / Khóa lại
                </button>
              </div>
            </div>

            {showLeaveForm && (
              <form
                onSubmit={handleSubmitLeaveRequest}
                style={{
                  marginTop: '14px',
                  padding: '14px',
                  borderRadius: '10px',
                  background: '#f0fdfa',
                  border: '1px solid #99f6e4',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                }}
              >
                <strong style={{ color: '#0f766e' }}>📝 Gửi đơn xin phép nghỉ học cho GVCN</strong>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
                  <label style={{ fontSize: '13.5px', fontWeight: 600 }}>Ngày nghỉ:</label>
                  <input
                    type="date"
                    value={leaveDate}
                    onChange={(e) => setLeaveDate(e.target.value)}
                    required
                    style={{ padding: '7px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff' }}
                  />
                  <label style={{ fontSize: '13.5px', fontWeight: 600 }}>Buổi:</label>
                  <select
                    value={leaveSession}
                    onChange={(e) => setLeaveSession(e.target.value)}
                    style={{ padding: '7px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', fontWeight: 600 }}
                  >
                    <option value="Buổi sáng">Buổi sáng</option>
                    <option value="Buổi chiều">Buổi chiều</option>
                    <option value="Cả ngày">Cả ngày</option>
                  </select>
                </div>
                <textarea
                  rows={2}
                  className="bulk-textarea"
                  placeholder="Lý do xin nghỉ học (VD: Đi khám bệnh, việc gia đình...)*"
                  value={leaveReason}
                  onChange={(e) => setLeaveReason(e.target.value)}
                  required
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button type="submit" className="primary-btn" disabled={isSubmittingLeave || !leaveReason.trim()}>
                    {isSubmittingLeave ? 'Đang gửi đơn...' : '📤 Gửi đơn xin phép'}
                  </button>
                </div>
              </form>
            )}

            {showChangePwdBox && (
              <form onSubmit={handleChangeMemberPassword} className="inline-form" style={{ marginTop: '12px' }}>
                <input
                  type="password"
                  placeholder="Mật khẩu mới (>= 4 ký tự) *"
                  value={newMemberPwd}
                  onChange={(e) => setNewMemberPwd(e.target.value)}
                  minLength={4}
                  required
                />
                <input
                  type="password"
                  placeholder="Nhập lại mật khẩu mới *"
                  value={confirmMemberPwd}
                  onChange={(e) => setConfirmMemberPwd(e.target.value)}
                  minLength={4}
                  required
                />
                <button type="submit" className="primary-btn" disabled={isChangingPwd}>
                  {isChangingPwd ? 'Đang lưu...' : '💾 Lưu MK mới'}
                </button>
              </form>
            )}
          </div>

          <div className="panel" style={{ marginBottom: '18px', borderLeft: '4px solid #0f766e' }}>
            <h3 style={{ marginTop: 0, color: '#0f766e' }}>📝 Đơn xin phép nghỉ học đã gửi ({leaveRequests.length})</h3>
            {leaveRequests.length === 0 ? (
              <div style={{ fontSize: '13.5px', color: '#64748b' }}>Chưa có đơn xin phép nào.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {leaveRequests.map((lr) => {
                  const stBadge = statusBadgeMap[lr.status] || statusBadgeMap.PENDING
                  return (
                    <div
                      key={lr.id}
                      style={{
                        padding: '10px 12px',
                        borderRadius: '8px',
                        background: '#f8fafc',
                        border: '1px solid #e2e8f0',
                        fontSize: '13.5px',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <div>
                          <strong>Nghỉ ngày {formatVNDate(lr.leave_date)}</strong> · <strong>{lr.session_label}</strong>
                        </div>
                        <span
                          style={{
                            padding: '3px 10px',
                            borderRadius: '999px',
                            fontSize: '12px',
                            fontWeight: 700,
                            background: stBadge.bg,
                            color: stBadge.color,
                          }}
                        >
                          {stBadge.label}
                        </span>
                      </div>
                      <div style={{ marginTop: '4px', color: '#334155' }}>Lý do: {lr.reason}</div>
                      {lr.teacher_note && (
                        <div style={{ marginTop: '4px', fontSize: '12.5px', color: '#0369a1' }}>
                          Lời nhắn GVCN: {lr.teacher_note}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          <div className="panel" style={{ marginBottom: '18px' }}>
            <h3 style={{ marginTop: 0 }}>⭐ Lịch sử chấm điểm rèn luyện ({scoreLogs.length} lượt)</h3>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr><th>Ngày</th><th>Tiêu chí</th><th>SL</th><th>Điểm</th><th>Ghi chú</th></tr>
                </thead>
                <tbody>
                  {scoreLogs.length === 0 ? (
                    <tr><td colSpan="5" className="empty-cell">Chưa có lượt chấm điểm nào.</td></tr>
                  ) : (
                    scoreLogs.map((l) => (
                      <tr key={l.id}>
                        <td>{formatVNDate(l.score_date)}</td>
                        <td>{criteriaMap[l.criterion_id] || `Tiêu chí #${l.criterion_id}`}</td>
                        <td>{l.quantity}</td>
                        <td>
                          <span className={Number(l.total_points) >= 0 ? 'point-plus' : 'point-minus'}>
                            {Number(l.total_points) > 0 ? `+${l.total_points}` : l.total_points}
                          </span>
                        </td>
                        <td>{l.note || '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="panel" style={{ marginBottom: '18px' }}>
            <h3 style={{ marginTop: 0 }}>💬 Gửi ý kiến tới GVCN</h3>
            <form onSubmit={handleSendFeedback} style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '14px' }}>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <label style={{ fontSize: '13.5px', fontWeight: 600 }}>Người gửi:</label>
                <select
                  value={senderRole}
                  onChange={(e) => setSenderRole(e.target.value)}
                  style={{ padding: '7px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff' }}
                >
                  <option value="Phụ huynh">Phụ huynh</option>
                  <option value="Học sinh">Học sinh</option>
                </select>
              </div>
              <textarea
                rows={2}
                className="bulk-textarea"
                placeholder="Nhập lời nhắn hoặc góp ý gửi thầy/cô chủ nhiệm..."
                value={feedbackText}
                onChange={(e) => setFeedbackText(e.target.value)}
                required
              />
              <button type="submit" className="primary-btn" disabled={isSendingFeedback || !feedbackText.trim()}>
                {isSendingFeedback ? 'Đang gửi...' : '📤 Gửi ý kiến'}
              </button>
            </form>

            {feedbacks.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {feedbacks.map((fb) => (
                  <div
                    key={fb.id}
                    style={{
                      padding: '10px 12px',
                      borderRadius: '8px',
                      background: '#f8fafc',
                      border: '1px solid #e2e8f0',
                      fontSize: '13.5px',
                    }}
                  >
                    <div>
                      <strong>{fb.sender_role}</strong> · <span style={{ color: '#64748b' }}>{formatVNDate(fb.feedback_date)}</span>
                    </div>
                    <div style={{ marginTop: '4px', whiteSpace: 'pre-wrap' }}>{fb.message}</div>
                    {fb.teacher_reply && (
                      <div style={{ marginTop: '6px', padding: '6px 10px', borderRadius: '6px', background: '#f0fdf4', color: '#14532d' }}>
                        <strong>GVCN trả lời:</strong> {fb.teacher_reply}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  )
}