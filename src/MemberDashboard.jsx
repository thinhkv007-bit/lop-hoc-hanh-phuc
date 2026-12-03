import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'

function toLocalYMD(date = new Date()) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function formatVNDate(ymd) {
  if (!ymd) return ''
  const [y, m, d] = ymd.split('-')
  if (!y || !m || !d) return ymd
  return `${d}/${m}/${y}`
}

function getCurrentWeekRange() {
  const now = new Date()
  const day = now.getDay()
  const diffToMonday = day === 0 ? 6 : day - 1
  const monday = new Date(now)
  monday.setDate(now.getDate() - diffToMonday)
  const sunday = new Date(monday)
  sunday.setDate(monday.getDate() + 6)
  return { start: toLocalYMD(monday), end: toLocalYMD(sunday) }
}

function getCurrentMonthRange() {
  const now = new Date()
  const firstDay = new Date(now.getFullYear(), now.getMonth(), 1)
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0)
  return { start: toLocalYMD(firstDay), end: toLocalYMD(lastDay) }
}

export default function MemberDashboard({ memberData, onRefresh, isRefreshing, onPasswordChanged }) {
  const [timeFilter, setTimeFilter] = useState('ALL') // 'ALL' | 'TODAY' | 'THIS_WEEK' | 'THIS_MONTH' | 'CUSTOM'
  const [customStartDate, setCustomStartDate] = useState(() => getCurrentWeekRange().start)
  const [customEndDate, setCustomEndDate] = useState(() => getCurrentWeekRange().end)

  const [activePassword, setActivePassword] = useState(() => memberData?.password || '')
  const [showChangePwdBox, setShowChangePwdBox] = useState(false)
  const [currentPwdInput, setCurrentPwdInput] = useState('')
  const [newPwdInput, setNewPwdInput] = useState('')
  const [confirmPwdInput, setConfirmPwdInput] = useState('')
  const [isChangingPwd, setIsChangingPwd] = useState(false)
  const [pwdStatus, setPwdStatus] = useState('')

  const [senderRole, setSenderRole] = useState('Phụ huynh')
  const [feedbackText, setFeedbackText] = useState('')
  const [isSendingFeedback, setIsSendingFeedback] = useState(false)
  const [feedbackStatus, setFeedbackStatus] = useState('')
  const [deletingFeedbackId, setDeletingFeedbackId] = useState(null)
  const [myFeedbacks, setMyFeedbacks] = useState([])
  const [isLoadingFeedbacks, setIsLoadingFeedbacks] = useState(false)

  const student = memberData?.student || {}
  const classInfo = memberData?.classInfo || {}
  const allLogs = memberData?.logs || []

  useEffect(() => {
    if (memberData?.password) {
      setActivePassword(memberData.password)
    }
  }, [memberData?.password])

  async function loadMyFeedbacks(pwdOverride) {
    const pwdToUse = pwdOverride ?? activePassword ?? memberData?.password
    if (!memberData?.classCode || !student?.id || !pwdToUse) return
    setIsLoadingFeedbacks(true)
    try {
      const { data, error } = await supabase.rpc('get_member_feedbacks_by_student', {
        p_class_code: memberData.classCode,
        p_student_id: Number(student.id),
        p_password: pwdToUse,
      })
      if (!error) {
        setMyFeedbacks(data || [])
      }
    } finally {
      setIsLoadingFeedbacks(false)
    }
  }

  useEffect(() => {
    loadMyFeedbacks()
  }, [memberData?.classCode, student?.id, activePassword])

  async function handleChangeStudentPassword(e) {
    e.preventDefault()
    setPwdStatus('')

    const cleanCurrent = currentPwdInput.trim()
    const cleanNew = newPwdInput.trim()
    const cleanConfirm = confirmPwdInput.trim()

    if (cleanNew.length < 4) {
      setPwdStatus('Mật khẩu mới phải có ít nhất 4 ký tự.')
      return
    }
    if (cleanNew !== cleanConfirm) {
      setPwdStatus('Mật khẩu mới và xác nhận mật khẩu chưa trùng khớp.')
      return
    }
    if (!memberData?.classCode || !student?.id) {
      setPwdStatus('Thiếu thông tin phiên đăng nhập, vui lòng đăng nhập lại.')
      return
    }

    setIsChangingPwd(true)
    try {
      const { data, error } = await supabase.rpc('change_student_member_password', {
        p_class_code: memberData.classCode,
        p_student_id: Number(student.id),
        p_current_password: cleanCurrent,
        p_new_password: cleanNew,
      })
      if (error) throw error
      if (!data?.ok) {
        setPwdStatus(data?.error || 'Không đổi được mật khẩu.')
        return
      }

      setActivePassword(cleanNew)
      if (onPasswordChanged) {
        onPasswordChanged(cleanNew)
      }
      setCurrentPwdInput('')
      setNewPwdInput('')
      setConfirmPwdInput('')
      setShowChangePwdBox(false)
      setPwdStatus('✅ Đã đổi mật khẩu riêng thành công! Lần sau em dùng mật khẩu mới này để đăng nhập.')
      await loadMyFeedbacks(cleanNew)
    } catch (err) {
      setPwdStatus('Lỗi đổi mật khẩu: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsChangingPwd(false)
    }
  }

  const todayStr = toLocalYMD()
  const weekRange = getCurrentWeekRange()
  const monthRange = getCurrentMonthRange()

  const isInvalidCustomRange =
    timeFilter === 'CUSTOM' &&
    Boolean(customStartDate) &&
    Boolean(customEndDate) &&
    customStartDate > customEndDate

  function handleSelectPreset(preset) {
    setTimeFilter(preset)
    if (preset === 'TODAY') {
      setCustomStartDate(todayStr)
      setCustomEndDate(todayStr)
    } else if (preset === 'THIS_WEEK') {
      setCustomStartDate(weekRange.start)
      setCustomEndDate(weekRange.end)
    } else if (preset === 'THIS_MONTH') {
      setCustomStartDate(monthRange.start)
      setCustomEndDate(monthRange.end)
    }
  }

  async function handleSendFeedback(e) {
    e.preventDefault()
    setFeedbackStatus('')
    const cleanMsg = feedbackText.trim()
    if (!cleanMsg) return

    const pwdToUse = activePassword || memberData?.password
    if (!memberData?.classCode || !student?.id || !pwdToUse) {
      setFeedbackStatus('Thiếu thông tin phiên đăng nhập, vui lòng đăng nhập lại.')
      return
    }

    setIsSendingFeedback(true)
    try {
      const { data, error } = await supabase.rpc('submit_member_feedback', {
        p_class_code: memberData.classCode,
        p_student_id: Number(student.id),
        p_password: pwdToUse,
        p_sender_role: senderRole,
        p_message: cleanMsg,
      })

      if (error) throw error
      if (!data?.ok) {
        setFeedbackStatus(data?.error || 'Không gửi được ý kiến.')
        return
      }

      setFeedbackText('')
      setFeedbackStatus('✅ Đã gửi ý kiến tới Giáo viên chủ nhiệm!')
      await loadMyFeedbacks(pwdToUse)
    } catch (err) {
      setFeedbackStatus('Lỗi gửi ý kiến: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsSendingFeedback(false)
    }
  }

  async function handleDeleteMyFeedback(fb) {
    if (!window.confirm('Bạn có chắc muốn xóa ý kiến này không?')) return
    setFeedbackStatus('')
    const pwdToUse = activePassword || memberData?.password
    if (!memberData?.classCode || !student?.id || !pwdToUse) {
      setFeedbackStatus('Thiếu thông tin phiên đăng nhập, vui lòng đăng nhập lại.')
      return
    }

    setDeletingFeedbackId(fb.id)
    try {
      const { data, error } = await supabase.rpc('delete_member_feedback', {
        p_class_code: memberData.classCode,
        p_student_id: Number(student.id),
        p_password: pwdToUse,
        p_feedback_id: Number(fb.id),
      })
      if (error) throw error
      if (!data?.ok) {
        setFeedbackStatus(data?.error || 'Không xóa được ý kiến.')
        return
      }
      setMyFeedbacks((prev) => prev.filter((item) => item.id !== fb.id))
      setFeedbackStatus('✅ Đã xóa ý kiến.')
    } catch (err) {
      setFeedbackStatus('Lỗi xóa ý kiến: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setDeletingFeedbackId(null)
    }
  }

  const filteredLogs = allLogs.filter((log) => {
    const d = log.score_date
    if (!d) return false
    if (timeFilter === 'TODAY') return d === todayStr
    if (timeFilter === 'THIS_WEEK') return d >= weekRange.start && d <= weekRange.end
    if (timeFilter === 'THIS_MONTH') return d >= monthRange.start && d <= monthRange.end
    if (timeFilter === 'CUSTOM') {
      if (customStartDate && d < customStartDate) return false
      if (customEndDate && d > customEndDate) return false
      return true
    }
    return true
  })

  const totalPlus = filteredLogs
    .filter((l) => Number(l.total_points) > 0)
    .reduce((sum, l) => sum + Number(l.total_points), 0)

  const totalMinus = filteredLogs
    .filter((l) => Number(l.total_points) < 0)
    .reduce((sum, l) => sum + Number(l.total_points), 0)

  const totalScore = totalPlus + totalMinus

  let timeLabel = 'Tất cả thời gian'
  if (timeFilter === 'TODAY') {
    timeLabel = `Hôm nay (${formatVNDate(todayStr)})`
  } else if (timeFilter === 'THIS_WEEK') {
    timeLabel = `Tuần này (${formatVNDate(weekRange.start)} – ${formatVNDate(weekRange.end)})`
  } else if (timeFilter === 'THIS_MONTH') {
    timeLabel = `Tháng này (${formatVNDate(monthRange.start)} – ${formatVNDate(monthRange.end)})`
  } else if (timeFilter === 'CUSTOM') {
    if (customStartDate && customEndDate) {
      timeLabel = `Từ ${formatVNDate(customStartDate)} đến ${formatVNDate(customEndDate)}`
    } else if (customStartDate) {
      timeLabel = `Từ ${formatVNDate(customStartDate)} trở đi`
    } else if (customEndDate) {
      timeLabel = `Đến ngày ${formatVNDate(customEndDate)}`
    }
  }

  return (
    <section className="dashboard-content">
      <div className="panel" style={{ marginBottom: '20px' }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            marginBottom: '16px',
          }}
        >
          <div>
            <h2 style={{ margin: 0 }}>🎒 Bảng điểm rèn luyện của {student.full_name}</h2>
            <p style={{ margin: '6px 0 0', fontSize: '14px', color: '#475569' }}>
              Lớp <strong>{classInfo.name || '7/5'}</strong> ({classInfo.school_year || '2026-2027'}) ·{' '}
              <strong>Tổ {student.group_number}</strong> · {student.group_role || 'Thành viên'}
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <span
              style={{
                padding: '6px 12px',
                borderRadius: '999px',
                background: '#f1f5f9',
                color: '#475569',
                fontSize: '13px',
                fontWeight: 600,
              }}
            >
              👁️ Chế độ chỉ xem
            </span>

            <button
              type="button"
              className="nav-back-btn"
              onClick={() => {
                setShowChangePwdBox((prev) => !prev)
                setPwdStatus('')
              }}
            >
              🔐 Đổi mật khẩu
            </button>

            <button
              type="button"
              className="nav-back-btn"
              disabled={isRefreshing}
              onClick={onRefresh}
            >
              {isRefreshing ? 'Đang cập nhật...' : '🔄 Tải lại điểm'}
            </button>
          </div>
        </div>

        {pwdStatus && (
          <div
            style={{
              marginBottom: '14px',
              padding: '10px 12px',
              borderRadius: '8px',
              fontSize: '13.5px',
              fontWeight: 600,
              background: pwdStatus.startsWith('✅') ? '#f0fdf4' : '#fef2f2',
              color: pwdStatus.startsWith('✅') ? '#15803d' : '#b91c1c',
              border: pwdStatus.startsWith('✅') ? '1px solid #bbf7d0' : '1px solid #fecaca',
            }}
          >
            {pwdStatus}
          </div>
        )}

        {showChangePwdBox && (
          <div
            style={{
              marginBottom: '16px',
              padding: '14px',
              borderRadius: '10px',
              background: '#f8fafc',
              border: '1px solid #cbd5e1',
            }}
          >
            <div style={{ fontWeight: 700, marginBottom: '10px', color: '#0f172a' }}>
              🔐 Đặt mật khẩu riêng cho tài khoản của {student.full_name}
            </div>
            <form onSubmit={handleChangeStudentPassword} className="inline-form">
              <input
                type="password"
                placeholder="Mật khẩu hiện tại *"
                value={currentPwdInput}
                onChange={(e) => setCurrentPwdInput(e.target.value)}
                required
              />
              <input
                type="password"
                placeholder="Mật khẩu mới (>= 4 ký tự) *"
                value={newPwdInput}
                onChange={(e) => setNewPwdInput(e.target.value)}
                minLength={4}
                required
              />
              <input
                type="password"
                placeholder="Nhập lại mật khẩu mới *"
                value={confirmPwdInput}
                onChange={(e) => setConfirmPwdInput(e.target.value)}
                minLength={4}
                required
              />
              <button type="submit" className="primary-btn" disabled={isChangingPwd}>
                {isChangingPwd ? 'Đang lưu...' : '💾 Lưu mật khẩu'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowChangePwdBox(false)
                  setCurrentPwdInput('')
                  setNewPwdInput('')
                  setConfirmPwdInput('')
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

        {/* Bộ lọc thời gian */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            background: '#f8fafc',
            border: '1px solid #e2e8f0',
            borderRadius: '10px',
            padding: '12px 14px',
            marginBottom: '16px',
          }}
        >
          <div className="filter-bar" style={{ margin: 0 }}>
            <button
              type="button"
              className={timeFilter === 'ALL' ? 'filter-btn active' : 'filter-btn'}
              onClick={() => handleSelectPreset('ALL')}
            >
              Tất cả
            </button>
            <button
              type="button"
              className={timeFilter === 'TODAY' ? 'filter-btn active' : 'filter-btn'}
              onClick={() => handleSelectPreset('TODAY')}
            >
              Hôm nay
            </button>
            <button
              type="button"
              className={timeFilter === 'THIS_WEEK' ? 'filter-btn active' : 'filter-btn'}
              onClick={() => handleSelectPreset('THIS_WEEK')}
            >
              Tuần này
            </button>
            <button
              type="button"
              className={timeFilter === 'THIS_MONTH' ? 'filter-btn active' : 'filter-btn'}
              onClick={() => handleSelectPreset('THIS_MONTH')}
            >
              Tháng này
            </button>
          </div>

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: '8px',
              padding: '4px 10px',
              borderRadius: '8px',
              border: timeFilter === 'CUSTOM' ? '1px solid #0284c7' : '1px solid #cbd5e1',
              background: timeFilter === 'CUSTOM' ? '#e0f2fe' : '#ffffff',
            }}
          >
            <label style={{ fontSize: '14px', fontWeight: 600, color: '#334155' }}>Từ ngày:</label>
            <input
              type="date"
              value={customStartDate}
              onChange={(e) => {
                setCustomStartDate(e.target.value)
                setTimeFilter('CUSTOM')
              }}
              style={{
                padding: '5px 8px',
                borderRadius: '6px',
                border: '1px solid #cbd5e1',
                background: '#ffffff',
              }}
            />
            <label style={{ fontSize: '14px', fontWeight: 600, color: '#334155' }}>Đến ngày:</label>
            <input
              type="date"
              value={customEndDate}
              onChange={(e) => {
                setCustomEndDate(e.target.value)
                setTimeFilter('CUSTOM')
              }}
              style={{
                padding: '5px 8px',
                borderRadius: '6px',
                border: '1px solid #cbd5e1',
                background: '#ffffff',
              }}
            />
          </div>
        </div>

        <div
          style={{
            fontSize: '14px',
            color: isInvalidCustomRange ? '#b91c1c' : '#475569',
            marginBottom: '16px',
            fontWeight: isInvalidCustomRange ? 600 : 400,
          }}
        >
          {isInvalidCustomRange
            ? '⚠️ Ngày bắt đầu đang lớn hơn ngày kết thúc. Hãy chọn lại khoảng ngày hợp lệ.'
            : `📅 Phạm vi đang xem: ${timeLabel}`}
        </div>

        {/* 4 thẻ thống kê tổng quan */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
            gap: '14px',
          }}
        >
          <div
            style={{
              background: totalScore >= 0 ? '#f0fdf4' : '#fef2f2',
              border: totalScore >= 0 ? '1px solid #bbf7d0' : '1px solid #fecaca',
              borderRadius: '12px',
              padding: '16px',
              textAlign: 'center',
            }}
          >
            <div style={{ fontSize: '13px', color: '#475569', marginBottom: '6px' }}>
              Tổng điểm rèn luyện
            </div>
            <div
              style={{
                fontSize: '28px',
                fontWeight: 800,
                color: totalScore >= 0 ? '#15803d' : '#b91c1c',
              }}
            >
              {totalScore > 0 ? `+${totalScore}` : totalScore}
            </div>
          </div>

          <div
            style={{
              background: '#f0fdf4',
              border: '1px solid #dcfce7',
              borderRadius: '12px',
              padding: '16px',
              textAlign: 'center',
            }}
          >
            <div style={{ fontSize: '13px', color: '#475569', marginBottom: '6px' }}>
              Tổng điểm cộng
            </div>
            <div style={{ fontSize: '24px', fontWeight: 700, color: '#15803d' }}>
              +{totalPlus}
            </div>
          </div>

          <div
            style={{
              background: '#fef2f2',
              border: '1px solid #fee2e2',
              borderRadius: '12px',
              padding: '16px',
              textAlign: 'center',
            }}
          >
            <div style={{ fontSize: '13px', color: '#475569', marginBottom: '6px' }}>
              Tổng điểm trừ
            </div>
            <div style={{ fontSize: '24px', fontWeight: 700, color: '#b91c1c' }}>
              {totalMinus}
            </div>
          </div>

          <div
            style={{
              background: '#f0f9ff',
              border: '1px solid #bae6fd',
              borderRadius: '12px',
              padding: '16px',
              textAlign: 'center',
            }}
          >
            <div style={{ fontSize: '13px', color: '#475569', marginBottom: '6px' }}>
              Số lượt đã chấm
            </div>
            <div style={{ fontSize: '24px', fontWeight: 700, color: '#0369a1' }}>
              {filteredLogs.length} lượt
            </div>
          </div>
        </div>
      </div>

      {/* Bảng chi tiết từng lượt điểm (chỉ xem) */}
      <div className="panel">
        <h3 style={{ marginTop: 0 }}>
          📝 Chi tiết các lượt chấm điểm của em ({filteredLogs.length} lượt)
        </h3>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>STT</th>
                <th>Ngày</th>
                <th>Tiêu chí rèn luyện</th>
                <th>SL</th>
                <th>Điểm/đv</th>
                <th>Tổng điểm</th>
                <th>Người chấm</th>
                <th>Ghi chú</th>
              </tr>
            </thead>
            <tbody>
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan="8" className="empty-cell">
                    Chưa có lượt chấm điểm nào trong khoảng thời gian này.
                  </td>
                </tr>
              ) : (
                filteredLogs.map((log, idx) => (
                  <tr key={log.id}>
                    <td>{idx + 1}</td>
                    <td>{formatVNDate(log.score_date)}</td>
                    <td><strong>{log.criterion_name}</strong></td>
                    <td>{log.quantity}</td>
                    <td>{log.points_per_unit > 0 ? `+${log.points_per_unit}` : log.points_per_unit}</td>
                    <td>
                      <span className={log.total_points >= 0 ? 'point-plus' : 'point-minus'}>
                        {log.total_points > 0 ? `+${log.total_points}` : log.total_points}
                      </span>
                    </td>
                    <td>{log.grader_name || 'Ban cán sự'}</td>
                    <td>{log.note || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Khung gửi ý kiến & xem phản hồi từ GVCN */}
      <div className="panel" style={{ marginTop: '20px', borderLeft: '4px solid #0284c7' }}>
        <h3 style={{ marginTop: 0 }}>💬 Gửi ý kiến / trao đổi với Giáo viên chủ nhiệm</h3>
        <p style={{ margin: '0 0 12px', fontSize: '13.5px', color: '#475569' }}>
          Học sinh hoặc phụ huynh có thắc mắc về điểm chấm hay chuyên cần trong ngày có thể gửi trực tiếp cho GVCN.
        </p>

        <form onSubmit={handleSendFeedback} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
            <label style={{ fontSize: '14px', fontWeight: 600 }}>Người gửi:</label>
            <select
              value={senderRole}
              onChange={(e) => setSenderRole(e.target.value)}
              style={{
                padding: '7px 10px',
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                background: '#ffffff',
              }}
            >
              <option value="Phụ huynh">Phụ huynh</option>
              <option value="Học sinh">Học sinh</option>
            </select>
          </div>

          <textarea
            rows={3}
            className="bulk-textarea"
            placeholder={`Nhập ý kiến của phụ huynh hoặc ${student.full_name || 'học sinh'} gửi GVCN...`}
            value={feedbackText}
            onChange={(e) => setFeedbackText(e.target.value)}
            required
          />

          <div>
            <button
              type="submit"
              className="primary-btn"
              disabled={isSendingFeedback || !feedbackText.trim()}
            >
              {isSendingFeedback ? 'Đang gửi...' : '📤 Gửi ý kiến cho GVCN'}
            </button>
          </div>

          {feedbackStatus && (
            <div
              style={{
                fontSize: '13.5px',
                fontWeight: 600,
                color: feedbackStatus.startsWith('✅') ? '#15803d' : '#b91c1c',
              }}
            >
              {feedbackStatus}
            </div>
          )}
        </form>

        {/* Lịch sử ý kiến đã gửi & phản hồi từ GVCN */}
        <div style={{ marginTop: '18px', paddingTop: '14px', borderTop: '1px solid #e2e8f0' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
            <strong style={{ fontSize: '14px', color: '#0f172a' }}>
              📜 Ý kiến đã gửi &amp; phản hồi của GVCN ({myFeedbacks.length})
            </strong>
            <button
              type="button"
              onClick={() => loadMyFeedbacks()}
              disabled={isLoadingFeedbacks}
              style={{
                padding: '4px 10px',
                borderRadius: '7px',
                border: '1px solid #cbd5e1',
                background: '#ffffff',
                cursor: 'pointer',
                fontSize: '12.5px',
                fontWeight: 600,
              }}
            >
              {isLoadingFeedbacks ? 'Đang tải...' : '🔄 Cập nhật phản hồi'}
            </button>
          </div>

          {myFeedbacks.length === 0 ? (
            <div style={{ fontSize: '13px', color: '#64748b' }}>
              Chưa có ý kiến nào được gửi cho học sinh này.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {myFeedbacks.map((fb) => (
                <div
                  key={fb.id}
                  style={{
                    background: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    borderRadius: '10px',
                    padding: '10px 12px',
                    fontSize: '13.5px',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '8px',
                      marginBottom: '4px',
                    }}
                  >
                    <div style={{ color: '#475569', fontSize: '12.5px' }}>
                      <strong>{fb.sender_role}</strong> · <span>{formatVNDate(fb.feedback_date)}</span>
                    </div>
                    <button
                      type="button"
                      className="danger-link"
                      disabled={deletingFeedbackId === fb.id}
                      onClick={() => handleDeleteMyFeedback(fb)}
                      style={{ fontSize: '12.5px', fontWeight: 600 }}
                    >
                      {deletingFeedbackId === fb.id ? 'Đang xóa...' : 'Xóa'}
                    </button>
                  </div>
                  <div style={{ color: '#0f172a', whiteSpace: 'pre-wrap' }}>{fb.message}</div>

                  {fb.teacher_reply ? (
                    <div
                      style={{
                        marginTop: '8px',
                        padding: '8px 10px',
                        borderRadius: '8px',
                        background: '#f0fdf4',
                        borderLeft: '3px solid #16a34a',
                        color: '#14532d',
                      }}
                    >
                      <div style={{ fontSize: '12px', fontWeight: 700, marginBottom: '2px' }}>
                        👩‍🏫 Phản hồi của GVCN:
                      </div>
                      <div style={{ whiteSpace: 'pre-wrap' }}>{fb.teacher_reply}</div>
                    </div>
                  ) : (
                    <div style={{ marginTop: '6px', fontSize: '12.5px', color: '#64748b', fontStyle: 'italic' }}>
                      ⏳ Chờ GVCN phản hồi...
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}