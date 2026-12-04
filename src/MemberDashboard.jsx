import { useEffect, useMemo, useState } from 'react'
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

function getLogPoints(log) {
  if (log?.total_points !== undefined && log?.total_points !== null) {
    return Number(log.total_points) || 0
  }
  return (Number(log?.quantity) || 1) * (Number(log?.points_per_unit) || 0)
}

function getGraderLabel(log, userNameMap = {}) {
  const directName =
    log?.grader_name ||
    log?.graded_by_name ||
    log?.created_by_name ||
    log?.recorder_name ||
    log?.teacher_name ||
    log?.leader_name ||
    ''
  if (String(directName).trim()) {
    return String(directName).trim()
  }

  const uid = log?.graded_by || log?.created_by || log?.user_id || ''
  if (uid && userNameMap[String(uid)]) {
    return userNameMap[String(uid)]
  }

  if (log?.graded_by_role === 'ADMIN' || log?.role === 'ADMIN') {
    return 'Giáo viên chủ nhiệm'
  }
  if (log?.graded_by_role === 'GROUP_LEADER' || log?.role === 'GROUP_LEADER') {
    return 'Ban cán sự'
  }

  return 'Ban cán sự / GVCN'
}

export default function MemberDashboard({
  memberData,
  classInfo,
  onBack,
  onRefresh,
  isRefreshing = false,
}) {
  const initialClass = memberData?.classInfo || classInfo || {}
  const initialStudent = memberData?.student || null
  const initialCode = String(
    memberData?.classCode || initialClass?.class_code || ''
  )
    .trim()
    .toUpperCase()
  const initialPassword = String(memberData?.password || '').trim()

  const [students, setStudents] = useState(initialStudent ? [initialStudent] : [])
  const [selectedStudentId, setSelectedStudentId] = useState(
    initialStudent?.id ? String(initialStudent.id) : ''
  )
  const [passwordInput, setPasswordInput] = useState(initialPassword)
  const [isUnlocked, setIsUnlocked] = useState(Boolean(initialStudent && initialCode))
  const [loadingList, setLoadingList] = useState(false)
  const [isVerifying, setIsVerifying] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  const [scoreLogs, setScoreLogs] = useState(memberData?.logs || [])
  const [attendanceLogs, setAttendanceLogs] = useState([])
  const [criteriaMap, setCriteriaMap] = useState({})
  const [userNameMap, setUserNameMap] = useState({})
  const [feedbacks, setFeedbacks] = useState([])
  const [leaveRequests, setLeaveRequests] = useState([])

  const [editingLeaveId, setEditingLeaveId] = useState(null)
  const [editLeaveDate, setEditLeaveDate] = useState('')
  const [editLeaveSession, setEditLeaveSession] = useState('Buổi sáng')
  const [editLeaveReason, setEditLeaveReason] = useState('')
  const [isUpdatingLeave, setIsUpdatingLeave] = useState(false)
  const [deletingLeaveId, setDeletingLeaveId] = useState(null)

  const [selectedScoreDate, setSelectedScoreDate] = useState('')
  const [hasUserPickedDate, setHasUserPickedDate] = useState(false)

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
    if (memberData?.logs) {
      setScoreLogs(memberData.logs)
    }
    if (memberData?.student) {
      setStudents([memberData.student])
      setSelectedStudentId(String(memberData.student.id))
      setIsUnlocked(true)
    }
    if (memberData?.password) {
      setPasswordInput(memberData.password)
    }
  }, [memberData])

  useEffect(() => {
    let active = true
    async function initPortal() {
      if (!initialCode) {
        if (active) {
          setLoadingList(false)
          setErrorMsg('Không tìm thấy mã lớp. Hãy nhập Mã lớp ở trang chủ hoặc bấm "← Về trang chọn cổng".')
        }
        return
      }

      setLoadingList(true)
      setErrorMsg('')
      try {
        const { data: listData, error: listErr } = await supabase.rpc('get_class_students_by_code_public', {
          p_class_code: initialCode,
        })
        if (!listErr && Array.isArray(listData) && listData.length > 0 && active) {
          setStudents(listData)
          if (!selectedStudentId) {
            setSelectedStudentId(String(listData[0].id))
          }
        }

        if (initialStudent?.id && initialPassword) {
          await loadMemberPrivateData(initialStudent.id, initialPassword, active)
        }
      } catch (err) {
        if (active) setErrorMsg('Lỗi tải dữ liệu: ' + (err.message || 'Vui lòng thử lại.'))
      } finally {
        if (active) setLoadingList(false)
      }
    }
    initPortal()
    return () => {
      active = false
    }
  }, [initialCode, initialStudent?.id])

  const scoredDatesDesc = useMemo(() => {
    const dateSet = new Set()
    for (const log of scoreLogs) {
      const d = String(log?.score_date || '').slice(0, 10)
      if (d) dateSet.add(d)
    }
    return Array.from(dateSet).sort((a, b) => b.localeCompare(a))
  }, [scoreLogs])

  const latestScoredDate = scoredDatesDesc[0] || ''

  useEffect(() => {
    if (!hasUserPickedDate) {
      if (latestScoredDate && selectedScoreDate !== latestScoredDate) {
        setSelectedScoreDate(latestScoredDate)
      } else if (!latestScoredDate && !selectedScoreDate) {
        setSelectedScoreDate(toLocalYMD())
      }
    }
  }, [latestScoredDate, hasUserPickedDate, selectedScoreDate])

  async function loadMemberPrivateData(studentId, pwd, active = true) {
    const { data, error } = await supabase.rpc('get_member_score_report_by_code', {
      p_class_code: initialCode,
      p_student_id: Number(studentId),
      p_password: pwd,
    })
    if (error) throw error
    if (!data?.ok) throw new Error(data?.error || 'Mật khẩu chưa đúng.')

    if (!active) return
    if (data.logs) setScoreLogs(data.logs)
    if (data.attendance_logs) setAttendanceLogs(data.attendance_logs)
    if (data.feedbacks) setFeedbacks(data.feedbacks)

    if (data.criteria) {
      const cMap = {}
      for (const c of data.criteria) {
        cMap[c.id] = c.criterion_name
      }
      setCriteriaMap(cMap)
    }

    const uMap = {}
    const possibleLists = [data.profiles, data.leaders, data.graders, data.users]
    for (const list of possibleLists) {
      if (Array.isArray(list)) {
        for (const item of list) {
          const idKey = item?.id || item?.user_id
          const nameVal = item?.full_name || item?.name || item?.email
          if (idKey && nameVal) {
            uMap[String(idKey)] = String(nameVal)
          }
        }
      }
    }
    if (Object.keys(uMap).length > 0) {
      setUserNameMap((prev) => ({ ...prev, ...uMap }))
    }

    const { data: leaveRes, error: leaveErr } = await supabase.rpc('get_student_leave_requests_member', {
      p_class_code: initialCode,
      p_student_id: Number(studentId),
      p_password: pwd,
    })
    if (!leaveErr && leaveRes?.ok && active) {
      setLeaveRequests(leaveRes.requests || [])
    }
  }

  async function handleUnlock(e) {
    e.preventDefault()
    if (!selectedStudentId || !passwordInput.trim()) return
    setIsVerifying(true)
    setErrorMsg('')
    setStatusBanner('')
    try {
      await loadMemberPrivateData(selectedStudentId, passwordInput.trim(), true)
      setHasUserPickedDate(false)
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
        p_class_code: initialCode,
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

  function handleStartEditLeave(lr) {
    setEditingLeaveId(lr.id)
    setEditLeaveDate(String(lr.leave_date || '').slice(0, 10) || toLocalYMD())
    setEditLeaveSession(lr.session_label || 'Buổi sáng')
    setEditLeaveReason(lr.reason || '')
    setErrorMsg('')
    setStatusBanner('')
  }

  function handleCancelEditLeave() {
    setEditingLeaveId(null)
    setEditLeaveDate('')
    setEditLeaveSession('Buổi sáng')
    setEditLeaveReason('')
  }

  async function handleSaveEditLeave(e, lr) {
    e.preventDefault()
    if (!selectedStudentId || !editLeaveDate || !editLeaveReason.trim()) return
    setIsUpdatingLeave(true)
    setErrorMsg('')
    setStatusBanner('')
    try {
      const { data, error } = await supabase.rpc('update_leave_request_member', {
        p_class_code: initialCode,
        p_student_id: Number(selectedStudentId),
        p_password: passwordInput.trim(),
        p_request_id: Number(lr.id),
        p_leave_date: editLeaveDate,
        p_session_label: editLeaveSession,
        p_reason: editLeaveReason.trim(),
      })
      if (error) throw error
      if (!data?.ok) {
        setErrorMsg(data?.error || 'Không cập nhật được đơn xin phép.')
        return
      }
      const updatedRow = data.request || {
        ...lr,
        leave_date: editLeaveDate,
        session_label: editLeaveSession,
        reason: editLeaveReason.trim(),
      }
      setLeaveRequests((prev) => prev.map((item) => (item.id === lr.id ? updatedRow : item)))
      handleCancelEditLeave()
      setStatusBanner('Đã cập nhật đơn xin phép thành công!')
    } catch (err) {
      setErrorMsg('Lỗi sửa đơn xin phép: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsUpdatingLeave(false)
    }
  }

  async function handleDeleteLeaveRequest(lr) {
    if (!window.confirm(`Xóa đơn xin nghỉ ngày ${formatVNDate(lr.leave_date)} (${lr.session_label})?`)) return
    setDeletingLeaveId(lr.id)
    setErrorMsg('')
    setStatusBanner('')
    try {
      const { data, error } = await supabase.rpc('delete_leave_request_member', {
        p_class_code: initialCode,
        p_student_id: Number(selectedStudentId),
        p_password: passwordInput.trim(),
        p_request_id: Number(lr.id),
      })
      if (error) throw error
      if (!data?.ok) {
        setErrorMsg(data?.error || 'Không xóa được đơn xin phép.')
        return
      }
      setLeaveRequests((prev) => prev.filter((item) => item.id !== lr.id))
      if (editingLeaveId === lr.id) handleCancelEditLeave()
      setStatusBanner('Đã xóa đơn xin phép (điểm danh có phép nếu đã duyệt vẫn được giữ nguyên).')
    } catch (err) {
      setErrorMsg('Lỗi xóa đơn xin phép: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setDeletingLeaveId(null)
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
        p_class_code: initialCode,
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
        p_class_code: initialCode,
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

  const selectedStudent =
    initialStudent || students.find((s) => String(s.id) === String(selectedStudentId)) || null

  const plusPoints = scoreLogs
    .filter((l) => getLogPoints(l) > 0)
    .reduce((s, l) => s + getLogPoints(l), 0)
  const minusPoints = scoreLogs
    .filter((l) => getLogPoints(l) < 0)
    .reduce((s, l) => s + getLogPoints(l), 0)
  const totalPoints = plusPoints + minusPoints

  const activeScoreDate = selectedScoreDate || latestScoredDate || toLocalYMD()
  const dayLogs = useMemo(
    () => scoreLogs.filter((l) => String(l?.score_date || '').slice(0, 10) === activeScoreDate),
    [scoreLogs, activeScoreDate]
  )
  const dayPlus = dayLogs.filter((l) => getLogPoints(l) > 0).reduce((s, l) => s + getLogPoints(l), 0)
  const dayMinus = dayLogs.filter((l) => getLogPoints(l) < 0).reduce((s, l) => s + getLogPoints(l), 0)
  const dayTotal = dayPlus + dayMinus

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
            🎒 Cổng Thành viên – Lớp {initialClass?.name || ''} ({initialClass?.school_year || '2026-2027'})
          </h2>
          <p className="subtitle" style={{ margin: '4px 0 0' }}>
            Xem điểm rèn luyện theo ngày, chuyên cần, xin phép nghỉ học &amp; trao đổi với GVCN
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {onRefresh && (
            <button
              type="button"
              className="nav-back-btn"
              onClick={async () => {
                setHasUserPickedDate(false)
                await onRefresh()
                if (selectedStudentId && passwordInput.trim()) {
                  await loadMemberPrivateData(selectedStudentId, passwordInput.trim(), true).catch(() => {})
                }
              }}
              disabled={isRefreshing}
            >
              {isRefreshing ? 'Đang tải...' : '🔄 Tải lại'}
            </button>
          )}
          {onBack && (
            <button type="button" className="nav-back-btn" onClick={onBack}>
              ← Về trang chọn cổng
            </button>
          )}
        </div>
      </div>

      {errorMsg && <div className="status-banner">{errorMsg}</div>}
      {statusBanner && <div className="status-banner">{statusBanner}</div>}

      {!isUnlocked ? (
        <div className="panel" style={{ maxWidth: '480px', margin: '0 auto' }}>
          <h3 style={{ marginTop: 0 }}>🔐 Chọn tên học sinh &amp; nhập mật khẩu</h3>
          {loadingList ? (
            <div style={{ color: '#64748b', padding: '12px 0' }}>Đang tải danh sách học sinh...</div>
          ) : students.length === 0 ? (
            <div style={{ color: '#64748b', padding: '12px 0' }}>Chưa có danh sách học sinh để hiển thị.</div>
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
                  Tổng điểm toàn kỳ:{' '}
                  <strong style={{ color: totalPoints >= 0 ? '#15803d' : '#b91c1c' }}>
                    {totalPoints > 0 ? `+${totalPoints}` : totalPoints}đ
                  </strong>{' '}
                  (Cộng +{plusPoints} · Trừ {minusPoints}) · Vắng:{' '}
                  <strong style={{ color: '#0369a1' }}>P: {pCount}</strong> ·{' '}
                  <strong style={{ color: '#b91c1c' }}>K: {kCount}</strong>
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

          <div className="panel" style={{ marginBottom: '18px', borderLeft: '4px solid #0284c7' }}>
            <div className="sub-nav" style={{ marginBottom: '10px', flexWrap: 'wrap', gap: '10px' }}>
              <div>
                <h3 style={{ margin: 0 }}>
                  ⭐ Điểm rèn luyện ngày {formatVNDate(activeScoreDate)}
                  {latestScoredDate === activeScoreDate && latestScoredDate ? (
                    <span
                      style={{
                        marginLeft: '8px',
                        padding: '2px 8px',
                        borderRadius: '999px',
                        fontSize: '11.5px',
                        fontWeight: 700,
                        background: '#e0f2fe',
                        color: '#0369a1',
                      }}
                    >
                      Mới nhất
                    </span>
                  ) : null}
                </h3>
                <div style={{ fontSize: '13.5px', color: '#475569', marginTop: '4px' }}>
                  {dayLogs.length > 0 ? (
                    <>
                      Điểm ngày {formatVNDate(activeScoreDate)}:{' '}
                      <strong style={{ color: dayTotal >= 0 ? '#15803d' : '#b91c1c' }}>
                        {dayTotal > 0 ? `+${dayTotal}` : dayTotal}đ
                      </strong>{' '}
                      (Cộng +{dayPlus} · Trừ {dayMinus} · {dayLogs.length} lượt)
                    </>
                  ) : (
                    <span style={{ color: '#b45309', fontWeight: 600 }}>
                      Chưa chấm điểm cho ngày {formatVNDate(activeScoreDate)}.
                    </span>
                  )}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <label style={{ fontSize: '13px', fontWeight: 600, color: '#334155' }}>Chọn ngày:</label>
                <input
                  type="date"
                  value={activeScoreDate}
                  onChange={(e) => {
                    if (e.target.value) {
                      setHasUserPickedDate(true)
                      setSelectedScoreDate(e.target.value)
                    }
                  }}
                  style={{
                    padding: '6px 10px',
                    borderRadius: '8px',
                    border: '1px solid #0284c7',
                    background: '#ffffff',
                    fontWeight: 600,
                  }}
                />
                {latestScoredDate && activeScoreDate !== latestScoredDate && (
                  <button
                    type="button"
                    className="nav-back-btn"
                    onClick={() => {
                      setHasUserPickedDate(false)
                      setSelectedScoreDate(latestScoredDate)
                    }}
                  >
                    Ngày mới nhất ({formatVNDate(latestScoredDate)})
                  </button>
                )}
              </div>
            </div>

            {scoredDatesDesc.length > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginBottom: '12px' }}>
                <span style={{ fontSize: '12.5px', color: '#64748b', fontWeight: 600 }}>Các ngày đã chấm:</span>
                {scoredDatesDesc.map((d) => {
                  const isSelected = d === activeScoreDate
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => {
                        setHasUserPickedDate(true)
                        setSelectedScoreDate(d)
                      }}
                      style={{
                        padding: '4px 10px',
                        borderRadius: '999px',
                        fontSize: '12.5px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        border: isSelected ? '1px solid #0284c7' : '1px solid #cbd5e1',
                        background: isSelected ? '#0284c7' : '#f8fafc',
                        color: isSelected ? '#ffffff' : '#334155',
                      }}
                    >
                      {formatVNDate(d)}
                    </button>
                  )
                })}
              </div>
            )}

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr><th>Tiêu chí</th><th style={{ width: '75px' }}>SL</th><th style={{ width: '95px' }}>Điểm</th><th>Người chấm</th></tr>
                </thead>
                <tbody>
                  {dayLogs.length === 0 ? (
                    <tr>
                      <td colSpan="4" className="empty-cell">
                        Chưa chấm điểm cho ngày {formatVNDate(activeScoreDate)}.
                      </td>
                    </tr>
                  ) : (
                    dayLogs.map((l) => {
                      const pts = getLogPoints(l)
                      const graderName = getGraderLabel(l, userNameMap)
                      return (
                        <tr key={l.id}>
                          <td><strong>{l.criterion_name || criteriaMap[l.criterion_id] || `Tiêu chí #${l.criterion_id}`}</strong></td>
                          <td>{l.quantity}</td>
                          <td>
                            <span className={pts >= 0 ? 'point-plus' : 'point-minus'}>
                              {pts > 0 ? `+${pts}` : pts}
                            </span>
                          </td>
                          <td style={{ color: '#0369a1', fontWeight: 600 }}>{graderName}</td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="panel" style={{ marginBottom: '18px', borderLeft: '4px solid #0f766e' }}>
            <h3 style={{ marginTop: 0, color: '#0f766e' }}>📝 Đơn xin phép nghỉ học đã gửi ({leaveRequests.length})</h3>
            {leaveRequests.length === 0 ? (
              <div style={{ fontSize: '13.5px', color: '#64748b' }}>Chưa có đơn xin phép nào.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {leaveRequests.map((lr) => {
                  const stBadge = statusBadgeMap[lr.status] || statusBadgeMap.PENDING
                  const isPending = lr.status === 'PENDING'
                  const isEditingThis = editingLeaveId === lr.id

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
                      {isEditingThis ? (
                        <form onSubmit={(e) => handleSaveEditLeave(e, lr)} style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                          <strong style={{ color: '#0f766e' }}>✏️ Sửa đơn xin phép</strong>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
                            <label style={{ fontSize: '13px', fontWeight: 600 }}>Ngày nghỉ:</label>
                            <input
                              type="date"
                              value={editLeaveDate}
                              onChange={(e) => setEditLeaveDate(e.target.value)}
                              required
                              style={{ padding: '6px 9px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff' }}
                            />
                            <label style={{ fontSize: '13px', fontWeight: 600 }}>Buổi:</label>
                            <select
                              value={editLeaveSession}
                              onChange={(e) => setEditLeaveSession(e.target.value)}
                              style={{ padding: '6px 9px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', fontWeight: 600 }}
                            >
                              <option value="Buổi sáng">Buổi sáng</option>
                              <option value="Buổi chiều">Buổi chiều</option>
                              <option value="Cả ngày">Cả ngày</option>
                            </select>
                          </div>
                          <textarea
                            rows={2}
                            className="bulk-textarea"
                            value={editLeaveReason}
                            onChange={(e) => setEditLeaveReason(e.target.value)}
                            placeholder="Lý do xin nghỉ học *"
                            required
                          />
                          <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                            <button type="submit" className="primary-btn" disabled={isUpdatingLeave || !editLeaveReason.trim()} style={{ padding: '6px 12px', fontSize: '12.5px' }}>
                              {isUpdatingLeave ? 'Đang lưu...' : '💾 Lưu đơn'}
                            </button>
                            <button
                              type="button"
                              onClick={handleCancelEditLeave}
                              style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', cursor: 'pointer', fontSize: '12.5px' }}
                            >
                              Hủy
                            </button>
                          </div>
                        </form>
                      ) : (
                        <>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <div>
                              <strong>Nghỉ ngày {formatVNDate(lr.leave_date)}</strong> · <strong>{lr.session_label}</strong>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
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
                              {isPending && (
                                <button
                                  type="button"
                                  onClick={() => handleStartEditLeave(lr)}
                                  style={{
                                    padding: '3px 9px',
                                    borderRadius: '6px',
                                    border: '1px solid #0284c7',
                                    background: '#e0f2fe',
                                    color: '#0369a1',
                                    cursor: 'pointer',
                                    fontSize: '12px',
                                    fontWeight: 600,
                                  }}
                                >
                                  ✏️ Sửa
                                </button>
                              )}
                              <button
                                type="button"
                                className="danger-link"
                                disabled={deletingLeaveId === lr.id}
                                onClick={() => handleDeleteLeaveRequest(lr)}
                                style={{ fontSize: '12px' }}
                              >
                                {deletingLeaveId === lr.id ? 'Đang xóa...' : 'Xóa'}
                              </button>
                            </div>
                          </div>
                          <div style={{ marginTop: '4px', color: '#334155' }}>Lý do: {lr.reason}</div>
                          {lr.teacher_note && (
                            <div style={{ marginTop: '4px', fontSize: '12.5px', color: '#0369a1' }}>
                              Lời nhắn GVCN: {lr.teacher_note}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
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