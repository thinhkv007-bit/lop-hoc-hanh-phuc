import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'

const SESSION_OPTIONS = ['Buổi sáng', 'Buổi chiều', 'Tiết 1', 'Tiết 2', 'Tiết 3', 'Tiết 4', 'Tiết 5']

function getLocalDateYMD(offsetDays = 0) {
  const now = new Date()
  now.setDate(now.getDate() + offsetDays)
  const tzOffsetMs = now.getTimezoneOffset() * 60000
  return new Date(now.getTime() - tzOffsetMs).toISOString().slice(0, 10)
}

function getGroupAttendanceDoneKey(classId, groupNum, dateStr, sessionStr) {
  return `lhhp_att_done_${classId || 'cls'}_${groupNum}_${dateStr}_${sessionStr}`
}

function getFullAttendanceStorageKey(userId, dateStr, sessionStr) {
  return `lhhp_full_att_${userId}_${dateStr}_${sessionStr}`
}

export default function LeaderDashboard({ currentUser }) {
  const [assignedGroup, setAssignedGroup] = useState(null)
  const [assignedClassId, setAssignedClassId] = useState(null)
  const [className, setClassName] = useState('7/5')
  const [lockedUntilDate, setLockedUntilDate] = useState('')
  const [students, setStudents] = useState([])
  const [allClassStudents, setAllClassStudents] = useState([])
  const [criteria, setCriteria] = useState([])
  const [logs, setLogs] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadingLogs, setLoadingLogs] = useState(false)
  const [message, setMessage] = useState('')

  const [selectedStudentId, setSelectedStudentId] = useState('')
  const [selectedCriterionId, setSelectedCriterionId] = useState('')
  const [quantity, setQuantity] = useState(1)
  const [scoreDate, setScoreDate] = useState(() => getLocalDateYMD(0))
  const [isSaving, setIsSaving] = useState(false)

  const [editingLogId, setEditingLogId] = useState(null)

  const [attendanceDate, setAttendanceDate] = useState(() => getLocalDateYMD(0))
  const [sessionLabel, setSessionLabel] = useState('Buổi sáng')
  const [absentMap, setAbsentMap] = useState({})
  const [hasConfirmedFull, setHasConfirmedFull] = useState(false)
  const [loadingAttendance, setLoadingAttendance] = useState(false)
  const [isSavingAttendance, setIsSavingAttendance] = useState(false)

  useEffect(() => {
    loadLeaderData()
  }, [currentUser.id])

  useEffect(() => {
    if (assignedGroup && scoreDate && !editingLogId) {
      fetchLogsByDate(scoreDate)
    }
  }, [scoreDate, assignedGroup])

  useEffect(() => {
    if (assignedGroup && attendanceDate && sessionLabel && students.length > 0) {
      fetchAttendanceForSession(attendanceDate, sessionLabel, students)
    } else if (assignedGroup && students.length === 0) {
      setAbsentMap({})
      setHasConfirmedFull(false)
    }
  }, [attendanceDate, sessionLabel, assignedGroup, students])

  function isDateLocked(targetDate) {
    if (!lockedUntilDate || !targetDate) return false
    return targetDate <= lockedUntilDate
  }

  async function fetchAttendanceForSession(targetDate, targetSession, studentList = students) {
    if (!targetDate || !targetSession) return
    setLoadingAttendance(true)
    try {
      const studentIds = studentList.map((s) => s.id)
      if (studentIds.length === 0) {
        setAbsentMap({})
        setHasConfirmedFull(false)
        return
      }

      const { data, error } = await supabase
        .from('student_attendance_logs')
        .select('student_id, status')
        .eq('recorded_by', currentUser.id)
        .eq('attendance_date', targetDate)
        .eq('session_label', targetSession)
        .in('student_id', studentIds)

      if (error) throw error

      const nextMap = {}
      ;(data || []).forEach((row) => {
        if (row.status === 'P' || row.status === 'K') {
          nextMap[String(row.student_id)] = row.status
        }
      })

      setAbsentMap(nextMap)

      const storageKey = getFullAttendanceStorageKey(currentUser.id, targetDate, targetSession)
      const savedFull = Object.keys(nextMap).length === 0 && window.localStorage.getItem(storageKey) === '1'
      setHasConfirmedFull(savedFull)
    } catch (err) {
      setMessage('Lỗi tải điểm danh: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setLoadingAttendance(false)
    }
  }

  function toggleAbsentStatus(studentId, statusCode) {
    if (isDateLocked(attendanceDate)) {
      setMessage(
        `Ngày ${formatDisplayDate(attendanceDate)} đã được Giáo viên khóa sổ (khóa đến ${formatDisplayDate(lockedUntilDate)}).`
      )
      return
    }
    const key = String(studentId)
    setHasConfirmedFull(false)
    window.localStorage.removeItem(getFullAttendanceStorageKey(currentUser.id, attendanceDate, sessionLabel))
    setAbsentMap((prev) => {
      const next = { ...prev }
      if (next[key] === statusCode) {
        delete next[key]
      } else {
        next[key] = statusCode
      }
      return next
    })
  }

  async function persistAttendanceMap(targetAbsentMap, markFullWhenEmpty = false) {
    if (!assignedGroup || students.length === 0) return
    if (isDateLocked(attendanceDate)) {
      setMessage(
        `Không thể lưu điểm danh ngày ${formatDisplayDate(attendanceDate)} vì đã khóa sổ đến ${formatDisplayDate(lockedUntilDate)}.`
      )
      return
    }

    setIsSavingAttendance(true)
    setMessage('')

    try {
      const studentIds = students.map((s) => s.id)

      const { error: delErr } = await supabase
        .from('student_attendance_logs')
        .delete()
        .eq('recorded_by', currentUser.id)
        .eq('attendance_date', attendanceDate)
        .eq('session_label', sessionLabel)
        .in('student_id', studentIds)

      if (delErr) throw delErr

      const rowsToInsert = students
        .filter((st) => targetAbsentMap[String(st.id)] === 'P' || targetAbsentMap[String(st.id)] === 'K')
        .map((st) => ({
          class_id: assignedClassId,
          group_number: assignedGroup,
          student_id: st.id,
          attendance_date: attendanceDate,
          session_label: sessionLabel,
          status: targetAbsentMap[String(st.id)],
          recorded_by: currentUser.id,
          updated_at: new Date().toISOString(),
        }))

      if (rowsToInsert.length > 0) {
        const { error: insErr } = await supabase
          .from('student_attendance_logs')
          .insert(rowsToInsert)

        if (insErr) throw insErr
      }

      const storageKey = getFullAttendanceStorageKey(currentUser.id, attendanceDate, sessionLabel)
      if (rowsToInsert.length === 0 && markFullWhenEmpty) {
        window.localStorage.setItem(storageKey, '1')
        setHasConfirmedFull(true)
        setMessage(
          `Đã xác nhận đủ mặt Tổ ${assignedGroup} (${sessionLabel} – ${formatDisplayDate(attendanceDate)}).`
        )
        const doneKey = getGroupAttendanceDoneKey(assignedClassId, assignedGroup, attendanceDate, sessionLabel)
      window.localStorage.setItem(doneKey, '1')
      window.dispatchEvent(new Event('storage'))
        return
      }

      window.localStorage.removeItem(storageKey)
      setHasConfirmedFull(false)
      const pCount = rowsToInsert.filter((r) => r.status === 'P').length
      const kCount = rowsToInsert.filter((r) => r.status === 'K').length
      setMessage(
        `Đã lưu điểm danh ${sessionLabel} (${formatDisplayDate(attendanceDate)}): ${pCount} vắng có phép (P), ${kCount} vắng không phép (K).`
      )
  
    const doneKey = getGroupAttendanceDoneKey(assignedClassId, assignedGroup, attendanceDate, sessionLabel)
      window.localStorage.setItem(doneKey, '1')
      window.dispatchEvent(new Event('storage'))
      }catch (err) {
      setMessage('Không lưu được điểm danh: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsSavingAttendance(false)
    }
  }

  async function handleSaveAttendance() {
    await persistAttendanceMap(absentMap, false)
  }

  async function handleMarkAllPresent() {
    setAbsentMap({})
    await persistAttendanceMap({}, true)
  }

  async function fetchLogsByDate(targetDate, showNotify = false) {
    if (!targetDate) return
    setLoadingLogs(true)
    try {
      const { data: logData, error: logErr } = await supabase
        .from('student_score_logs')
        .select('*')
        .eq('graded_by', currentUser.id)
        .eq('score_date', targetDate)
        .order('created_at', { ascending: false })

      if (logErr) throw logErr
      setLogs(logData || [])
      if (showNotify) {
        setMessage(
          logData && logData.length > 0
            ? `Đã tải ${logData.length} lượt chấm điểm của ngày ${formatDisplayDate(targetDate)}.`
            : `Ngày ${formatDisplayDate(targetDate)} chưa có dữ liệu chấm điểm.`
        )
      }
    } catch (err) {
      setMessage('Lỗi tải dữ liệu ngày: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setLoadingLogs(false)
    }
  }

    async function loadLeaderData() {
    setLoading(true)
    setMessage('')
    try {
      const { data: assignment, error: assignErr } = await supabase
        .from('grading_assignments')
        .select('assigned_group, class_id, status')
        .eq('user_id', currentUser.id)
        .is('revoked_at', null)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()

      if (assignErr) throw assignErr

      if (!assignment) {
        setMessage('Tài khoản của bạn chưa được Giáo viên phân công tổ phụ trách.')
        setLoading(false)
        return
      }

      setAssignedGroup(assignment.assigned_group)
      setAssignedClassId(assignment.class_id)

      const { data: cls } = await supabase
        .from('classes')
        .select('name, locked_until_date')
        .eq('id', assignment.class_id)
        .single()
      if (cls?.name) setClassName(cls.name)
      setLockedUntilDate(cls?.locked_until_date || '')

      const { data: studentData, error: stErr } = await supabase
        .from('students')
        .select('*')
        .eq('class_id', assignment.class_id)
        .eq('group_number', assignment.assigned_group)
        .eq('is_active', true)
        .order('full_name', { ascending: true })

      if (stErr) throw stErr
      const listSt = studentData || []
      setStudents(listSt)
      if (listSt.length > 0) {
        setSelectedStudentId(String(listSt[0].id))
      }

      const { data: allStData } = await supabase
        .from('students')
        .select('*')
        .eq('class_id', assignment.class_id)
        .order('full_name', { ascending: true })
      setAllClassStudents(allStData || [])

      const { data: criteriaData, error: crErr } = await supabase
        .from('scoring_criteria')
        .select('*')
        .eq('is_active', true)
        .order('id', { ascending: true })

      if (crErr) throw crErr
      setCriteria(criteriaData || [])
      if (criteriaData && criteriaData.length > 0) {
        setSelectedCriterionId(String(criteriaData[0].id))
      }

      await fetchLogsByDate(scoreDate)
      if (listSt.length > 0) {
        await fetchAttendanceForSession(attendanceDate, sessionLabel, listSt)
      }
    } catch (err) {
      setMessage('Lỗi tải dữ liệu: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setLoading(false)
    }
  }


  function formatDisplayDate(isoDate) {
    if (!isoDate) return ''
    const parts = isoDate.split('-')
    if (parts.length !== 3) return isoDate
    return `${parts[2]}/${parts[1]}/${parts[0]}`
  }

  function handleStartEdit(log) {
    if (isDateLocked(log.score_date)) {
      setMessage(
        `Không thể sửa lượt chấm ngày ${formatDisplayDate(log.score_date)} vì Giáo viên đã khóa sổ đến ${formatDisplayDate(lockedUntilDate)}.`
      )
      return
    }
    setEditingLogId(log.id)
    setSelectedStudentId(String(log.student_id))
    setSelectedCriterionId(String(log.criterion_id))
    setQuantity(log.quantity)
    setScoreDate(log.score_date)
    setMessage('Đang chỉnh sửa lượt chấm điểm. Hãy sửa thông tin bên trên rồi bấm "Cập nhật".')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function handleCancelEdit() {
    setEditingLogId(null)
    setQuantity(1)
    setMessage('')
    fetchLogsByDate(scoreDate)
  }

  async function handleDeleteLog(log) {
    if (isDateLocked(log.score_date)) {
      setMessage(
        `Không thể xóa lượt chấm ngày ${formatDisplayDate(log.score_date)} vì Giáo viên đã khóa sổ đến ${formatDisplayDate(lockedUntilDate)}.`
      )
      return
    }
    const stName = getStudentName(log.student_id)
    const ok = window.confirm(
      `Bạn có chắc muốn xóa lượt chấm điểm của "${stName}" ngày ${formatDisplayDate(log.score_date)} không?`
    )
    if (!ok) return

    setMessage('')
    try {
      const { error } = await supabase
        .from('student_score_logs')
        .delete()
        .eq('id', log.id)
        .eq('graded_by', currentUser.id)

      if (error) throw error

      setLogs((prev) => prev.filter((item) => item.id !== log.id))
      if (editingLogId === log.id) {
        handleCancelEdit()
      }
      setMessage(`Đã xóa lượt chấm điểm của "${stName}".`)
    } catch (err) {
      setMessage('Không xóa được lượt chấm: ' + (err.message || 'Vui lòng thử lại.'))
    }
  }

  async function handleSaveScore(e) {
    e.preventDefault()
    if (!selectedStudentId || !selectedCriterionId) return

    if (isDateLocked(scoreDate)) {
      setMessage(
        `Ngày ${formatDisplayDate(scoreDate)} đã bị khóa sổ (khóa đến ${formatDisplayDate(lockedUntilDate)}). Vui lòng chọn ngày sau ngày khóa sổ.`
      )
      return
    }

    const criterion = criteria.find((c) => String(c.id) === String(selectedCriterionId))
    if (!criterion) return

    setIsSaving(true)
    setMessage('')

    const qty = Math.max(1, Number(quantity) || 1)
    const totalPoints = qty * criterion.points
    const st = students.find((s) => String(s.id) === String(selectedStudentId))

    try {
      if (editingLogId) {
        const { error } = await supabase
          .from('student_score_logs')
          .update({
            student_id: Number(selectedStudentId),
            criterion_id: Number(selectedCriterionId),
            score_date: scoreDate,
            quantity: qty,
            points_per_unit: criterion.points,
          })
          .eq('id', editingLogId)
          .eq('graded_by', currentUser.id)

        if (error) throw error

        setEditingLogId(null)
        setQuantity(1)
        await fetchLogsByDate(scoreDate)
        setMessage(
          `Đã cập nhật thành ${totalPoints > 0 ? '+' + totalPoints : totalPoints} điểm cho "${st?.full_name || 'học sinh'}" (ngày ${formatDisplayDate(scoreDate)}).`
        )
      } else {
        const { error } = await supabase
          .from('student_score_logs')
          .insert([
            {
              student_id: Number(selectedStudentId),
              criterion_id: Number(selectedCriterionId),
              score_date: scoreDate,
              quantity: qty,
              points_per_unit: criterion.points,
              graded_by: currentUser.id,
              note: null,
              created_at: new Date().toISOString(),
              request_id: crypto.randomUUID(),
            },
          ])

        if (error) throw error

        setQuantity(1)
        await fetchLogsByDate(scoreDate)
        setMessage(
          `Đã ghi nhận ${totalPoints > 0 ? '+' + totalPoints : totalPoints} điểm cho "${st?.full_name || 'học sinh'}" (ngày ${formatDisplayDate(scoreDate)}).`
        )
      }
    } catch (err) {
      setMessage('Không lưu được điểm: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsSaving(false)
    }
  }

    function getStudentName(id) {
    const st =
      allClassStudents.find((s) => Number(s.id) === Number(id)) ||
      students.find((s) => Number(s.id) === Number(id))
    return st ? st.full_name : `HS #${id}`
  }


  function getCriterionName(id) {
    const cr = criteria.find((c) => c.id === id)
    return cr ? cr.criterion_name : `Tiêu chí #${id}`
  }

  if (loading) {
    return <div className="loading-box">Đang tải dữ liệu phân công...</div>
  }

  const todayYMD = getLocalDateYMD(0)
  const yesterdayYMD = getLocalDateYMD(-1)
  const absentPCount = Object.values(absentMap).filter((v) => v === 'P').length
  const absentKCount = Object.values(absentMap).filter((v) => v === 'K').length
  const scoreDateLocked = isDateLocked(scoreDate)
  const attDateLocked = isDateLocked(attendanceDate)

  return (
    <section className="dashboard-content">
      <h2>
        Cổng chấm điểm Ban cán sự – Lớp {className}
        {assignedGroup ? ` (Phụ trách Tổ ${assignedGroup})` : ''}
      </h2>

      {lockedUntilDate && (
        <div
          style={{
            background: '#fffbeb',
            border: '1px solid #f59e0b',
            color: '#92400e',
            padding: '10px 14px',
            borderRadius: '10px',
            marginBottom: '14px',
            fontSize: '14px',
            fontWeight: 600,
          }}
        >
          🔒 Giáo viên đã khóa sổ dữ liệu đến ngày <strong>{formatDisplayDate(lockedUntilDate)}</strong>. Các ngày từ {formatDisplayDate(lockedUntilDate)} trở về trước không thể thêm, sửa hoặc xóa.
        </div>
      )}

      {message && <div className="status-banner">{message}</div>}

      {assignedGroup && (
        <>
          <div className="panel" style={{ marginBottom: '24px' }}>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px',
                marginBottom: '10px',
              }}
            >
              <h3 style={{ margin: 0 }}>
                {editingLogId
                  ? `✏️ Đang sửa lượt chấm điểm – Tổ ${assignedGroup}`
                  : `📝 Ghi nhận điểm rèn luyện – Tổ ${assignedGroup}`}
              </h3>

              <div style={{ display: 'flex', gap: '6px' }}>
                <button
                  type="button"
                  onClick={() => setScoreDate(yesterdayYMD)}
                  style={{
                    padding: '5px 10px',
                    borderRadius: '7px',
                    border: scoreDate === yesterdayYMD ? '1px solid #0284c7' : '1px solid #cbd5e1',
                    background: scoreDate === yesterdayYMD ? '#e0f2fe' : '#f8fafc',
                    color: scoreDate === yesterdayYMD ? '#0369a1' : '#334155',
                    fontSize: '12px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Hôm qua
                </button>
                <button
                  type="button"
                  onClick={() => setScoreDate(todayYMD)}
                  style={{
                    padding: '5px 10px',
                    borderRadius: '7px',
                    border: scoreDate === todayYMD ? '1px solid #0284c7' : '1px solid #cbd5e1',
                    background: scoreDate === todayYMD ? '#e0f2fe' : '#f8fafc',
                    color: scoreDate === todayYMD ? '#0369a1' : '#334155',
                    fontSize: '12px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Hôm nay
                </button>
              </div>
            </div>

            {students.length === 0 ? (
              <p className="subtitle">Tổ {assignedGroup} hiện chưa có học sinh nào trong danh sách.</p>
            ) : (
              <form onSubmit={handleSaveScore} className="inline-form">
                <select
                  value={selectedStudentId}
                  onChange={(e) => setSelectedStudentId(e.target.value)}
                  required
                >
                  {students.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.full_name}
                    </option>
                  ))}
                </select>

                <select
                  value={selectedCriterionId}
                  onChange={(e) => setSelectedCriterionId(e.target.value)}
                  required
                >
                  {criteria.map((cr) => (
                    <option key={cr.id} value={cr.id}>
                      {cr.criterion_name} ({cr.points > 0 ? `+${cr.points}` : cr.points}đ)
                    </option>
                  ))}
                </select>

                <input
                  type="number"
                  min={1}
                  max={150}
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  title="Số lần"
                  required
                />

                <input
                  type="date"
                  value={scoreDate}
                  onChange={(e) => setScoreDate(e.target.value)}
                  required
                />

                <button
                  type="button"
                  onClick={() => fetchLogsByDate(scoreDate, true)}
                  disabled={loadingLogs}
                  style={{
                    padding: '10px 14px',
                    borderRadius: '10px',
                    border: '1px solid #0284c7',
                    background: '#e0f2fe',
                    color: '#0369a1',
                    fontWeight: 600,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {loadingLogs ? 'Đang tải...' : '🔄 Tải dữ liệu ngày'}
                </button>

                <button
                  type="submit"
                  className="primary-btn"
                  disabled={isSaving || scoreDateLocked}
                >
                  {scoreDateLocked
                    ? '🔒 Đã khóa sổ'
                    : isSaving
                    ? 'Đang lưu...'
                    : editingLogId
                    ? 'Cập nhật'
                    : 'Lưu điểm'}
                </button>

                {editingLogId && (
                  <button
                    type="button"
                    onClick={handleCancelEdit}
                    style={{
                      padding: '10px 14px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      background: '#f8fafc',
                      cursor: 'pointer',
                    }}
                  >
                    Hủy
                  </button>
                )}
              </form>
            )}
          </div>

          <div className="panel" style={{ marginBottom: '24px' }}>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                marginBottom: '12px',
              }}
            >
              <div>
                <h3 style={{ margin: 0 }}>
                  📋 Điểm danh vắng mặt – Tổ {assignedGroup}
                </h3>
                <p className="subtitle" style={{ margin: '4px 0 0 0' }}>
                  Chỉ chọn khi học sinh vắng: <strong>P</strong> = Vắng có phép, <strong>K</strong> = Vắng không phép (nếu cả tổ đi học đủ, bấm <strong>✓ Đủ mặt buổi này</strong>).
                </p>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => setAttendanceDate(yesterdayYMD)}
                  style={{
                    padding: '6px 10px',
                    borderRadius: '8px',
                    border: attendanceDate === yesterdayYMD ? '1px solid #0284c7' : '1px solid #cbd5e1',
                    background: attendanceDate === yesterdayYMD ? '#e0f2fe' : '#f8fafc',
                    color: attendanceDate === yesterdayYMD ? '#0369a1' : '#334155',
                    fontSize: '12px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Hôm qua
                </button>
                <button
                  type="button"
                  onClick={() => setAttendanceDate(todayYMD)}
                  style={{
                    padding: '6px 10px',
                    borderRadius: '8px',
                    border: attendanceDate === todayYMD ? '1px solid #0284c7' : '1px solid #cbd5e1',
                    background: attendanceDate === todayYMD ? '#e0f2fe' : '#f8fafc',
                    color: attendanceDate === todayYMD ? '#0369a1' : '#334155',
                    fontSize: '12px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Hôm nay
                </button>
                <input
                  type="date"
                  value={attendanceDate}
                  onChange={(e) => setAttendanceDate(e.target.value)}
                />
                <select
                  value={sessionLabel}
                  onChange={(e) => setSessionLabel(e.target.value)}
                >
                  {SESSION_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleMarkAllPresent}
                  disabled={isSavingAttendance || loadingAttendance || students.length === 0 || attDateLocked}
                  style={{
                    padding: '10px 12px',
                    borderRadius: '10px',
                    border: '1px solid #16a34a',
                    background: '#dcfce7',
                    color: '#15803d',
                    fontWeight: 700,
                    cursor: attDateLocked ? 'not-allowed' : 'pointer',
                    whiteSpace: 'nowrap',
                    opacity: attDateLocked ? 0.6 : 1,
                  }}
                >
                  ✓ Đủ mặt buổi này
                </button>
                <button
                  type="button"
                  className="primary-btn"
                  onClick={handleSaveAttendance}
                  disabled={isSavingAttendance || loadingAttendance || students.length === 0 || attDateLocked}
                >
                  {attDateLocked ? '🔒 Đã khóa sổ' : isSavingAttendance ? 'Đang lưu...' : '💾 Lưu điểm danh'}
                </button>
              </div>
            </div>

            <div style={{ marginBottom: '12px', fontSize: '0.95rem' }}>
              Vắng buổi này: <strong>{absentPCount + absentKCount}</strong> em (
              <strong style={{ color: '#0369a1' }}>P: {absentPCount}</strong> ·{' '}
              <strong style={{ color: '#b91c1c' }}>K: {absentKCount}</strong>)
              {hasConfirmedFull && absentPCount === 0 && absentKCount === 0 && (
                <span
                  style={{
                    marginLeft: '10px',
                    padding: '3px 10px',
                    borderRadius: '999px',
                    background: '#dcfce7',
                    color: '#15803d',
                    fontSize: '12px',
                    fontWeight: 700,
                  }}
                >
                  ✓ Đã xác nhận đủ mặt
                </span>
              )}
            </div>

            {students.length === 0 ? (
              <p className="subtitle">Tổ {assignedGroup} hiện chưa có học sinh nào.</p>
            ) : loadingAttendance ? (
              <p className="subtitle">Đang tải dữ liệu điểm danh...</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th style={{ width: '56px' }}>STT</th>
                      <th>Học sinh</th>
                      <th style={{ width: '210px' }}>Vắng mặt (chọn nếu vắng)</th>
                      <th style={{ width: '130px' }}>Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody>
                    {students.map((st, idx) => {
                      const status = absentMap[String(st.id)] || ''
                      return (
                        <tr key={st.id}>
                          <td>{idx + 1}</td>
                          <td><strong>{st.full_name}</strong></td>
                          <td>
                            <div style={{ display: 'flex', gap: '8px' }}>
                              <button
                                type="button"
                                disabled={attDateLocked}
                                onClick={() => toggleAbsentStatus(st.id, 'P')}
                                style={{
                                  padding: '5px 14px',
                                  borderRadius: '6px',
                                  border: '1px solid #0284c7',
                                  background: status === 'P' ? '#0284c7' : '#e0f2fe',
                                  color: status === 'P' ? '#ffffff' : '#0369a1',
                                  fontWeight: 700,
                                  cursor: attDateLocked ? 'not-allowed' : 'pointer',
                                  opacity: attDateLocked ? 0.6 : 1,
                                }}
                              >
                                P
                              </button>
                              <button
                                type="button"
                                disabled={attDateLocked}
                                onClick={() => toggleAbsentStatus(st.id, 'K')}
                                style={{
                                  padding: '5px 14px',
                                  borderRadius: '6px',
                                  border: '1px solid #dc2626',
                                  background: status === 'K' ? '#dc2626' : '#fee2e2',
                                  color: status === 'K' ? '#ffffff' : '#b91c1c',
                                  fontWeight: 700,
                                  cursor: attDateLocked ? 'not-allowed' : 'pointer',
                                  opacity: attDateLocked ? 0.6 : 1,
                                }}
                              >
                                K
                              </button>
                            </div>
                          </td>
                          <td>
                            {status === 'P' ? (
                              <strong style={{ color: '#0369a1' }}>Vắng phép (P)</strong>
                            ) : status === 'K' ? (
                              <strong style={{ color: '#b91c1c' }}>Vắng không phép (K)</strong>
                            ) : (
                              <span style={{ color: '#64748b' }}>Có mặt</span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="panel">
            <h3>
              📊 Kết quả chấm điểm ngày {formatDisplayDate(scoreDate)} ({logs.length})
            </h3>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Ngày</th>
                    <th>Học sinh</th>
                    <th>Tiêu chí</th>
                    <th>SL</th>
                    <th>Tổng điểm</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {loadingLogs ? (
                    <tr>
                      <td colSpan="6" className="empty-cell">
                        Đang tải dữ liệu ngày {formatDisplayDate(scoreDate)}...
                      </td>
                    </tr>
                  ) : logs.length === 0 ? (
                    <tr>
                      <td colSpan="6" className="empty-cell">
                        Chưa có lượt chấm điểm nào trong ngày {formatDisplayDate(scoreDate)}.
                      </td>
                    </tr>
                  ) : (
                    logs.map((log) => {
                      const rowLocked = isDateLocked(log.score_date)
                      return (
                        <tr key={log.id}>
                          <td>{formatDisplayDate(log.score_date)}</td>
                          <td><strong>{getStudentName(log.student_id)}</strong></td>
                          <td>{getCriterionName(log.criterion_id)}</td>
                          <td>{log.quantity}</td>
                          <td>
                            <span className={log.total_points >= 0 ? 'point-plus' : 'point-minus'}>
                              {log.total_points > 0 ? `+${log.total_points}` : log.total_points}
                            </span>
                          </td>
                          <td>
                            {rowLocked ? (
                              <span style={{ fontSize: '12px', color: '#92400e', fontWeight: 600 }}>
                                🔒 Đã khóa sổ
                              </span>
                            ) : (
                              <div style={{ display: 'flex', gap: '8px' }}>
                                <button
                                  type="button"
                                  onClick={() => handleStartEdit(log)}
                                  style={{
                                    padding: '4px 10px',
                                    borderRadius: '6px',
                                    border: '1px solid #0284c7',
                                    background: '#e0f2fe',
                                    color: '#0369a1',
                                    cursor: 'pointer',
                                    fontWeight: 600,
                                  }}
                                >
                                  Sửa
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteLog(log)}
                                  style={{
                                    padding: '4px 10px',
                                    borderRadius: '6px',
                                    border: '1px solid #dc2626',
                                    background: '#fee2e2',
                                    color: '#b91c1c',
                                    cursor: 'pointer',
                                    fontWeight: 600,
                                  }}
                                >
                                  Xóa
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </section>
  )
}