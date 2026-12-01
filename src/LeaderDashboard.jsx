import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'

export default function LeaderDashboard({ currentUser }) {
  const [assignedGroup, setAssignedGroup] = useState(null)
  const [className, setClassName] = useState('7/5')
  const [students, setStudents] = useState([])
  const [criteria, setCriteria] = useState([])
  const [logs, setLogs] = useState([])
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')

  // Form chấm điểm
  const [selectedStudentId, setSelectedStudentId] = useState('')
  const [selectedCriterionId, setSelectedCriterionId] = useState('')
  const [quantity, setQuantity] = useState(1)
  const [scoreDate, setScoreDate] = useState(new Date().toISOString().slice(0, 10))
  const [note, setNote] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  // Trạng thái đang sửa lượt chấm
  const [editingLogId, setEditingLogId] = useState(null)

  useEffect(() => {
    loadLeaderData()
  }, [currentUser.id])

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

      const { data: cls } = await supabase
        .from('classes')
        .select('name')
        .eq('id', assignment.class_id)
        .single()
      if (cls?.name) setClassName(cls.name)

      const { data: studentData, error: stErr } = await supabase
        .from('students')
        .select('*')
        .eq('class_id', assignment.class_id)
        .eq('group_number', assignment.assigned_group)
        .eq('is_active', true)
        .order('full_name', { ascending: true })

      if (stErr) throw stErr
      setStudents(studentData || [])
      if (studentData && studentData.length > 0) {
        setSelectedStudentId(String(studentData[0].id))
      }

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

      const { data: logData, error: logErr } = await supabase
        .from('student_score_logs')
        .select('*')
        .eq('graded_by', currentUser.id)
        .order('created_at', { ascending: false })
        .limit(20)

      if (logErr) throw logErr
      setLogs(logData || [])
    } catch (err) {
      setMessage('Lỗi tải dữ liệu: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setLoading(false)
    }
  }

  function handleStartEdit(log) {
    setEditingLogId(log.id)
    setSelectedStudentId(String(log.student_id))
    setSelectedCriterionId(String(log.criterion_id))
    setQuantity(log.quantity)
    setScoreDate(log.score_date)
    setNote(log.note || '')
    setMessage('Đang chỉnh sửa lượt chấm điểm. Hãy sửa thông tin bên trên rồi bấm "Cập nhật".')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function handleCancelEdit() {
    setEditingLogId(null)
    setQuantity(1)
    setNote('')
    setScoreDate(new Date().toISOString().slice(0, 10))
    setMessage('')
  }

  async function handleDeleteLog(log) {
    const stName = getStudentName(log.student_id)
    const ok = window.confirm(`Bạn có chắc muốn xóa lượt chấm điểm của "${stName}" ngày ${log.score_date} không?`)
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

    const criterion = criteria.find((c) => String(c.id) === String(selectedCriterionId))
    if (!criterion) return

    setIsSaving(true)
    setMessage('')

    const qty = Math.max(1, Number(quantity) || 1)
    const totalPoints = qty * criterion.points
    const st = students.find((s) => String(s.id) === String(selectedStudentId))

    try {
      if (editingLogId) {
        // Cập nhật lượt chấm đang sửa
        const { data, error } = await supabase
          .from('student_score_logs')
          .update({
            student_id: Number(selectedStudentId),
            criterion_id: Number(selectedCriterionId),
            score_date: scoreDate,
            quantity: qty,
            points_per_unit: criterion.points,
            note: note.trim() || null,
          })
          .eq('id', editingLogId)
          .eq('graded_by', currentUser.id)
          .select()
          .single()

        if (error) throw error

        setLogs((prev) => prev.map((item) => (item.id === editingLogId ? data : item)))
        setEditingLogId(null)
        setQuantity(1)
        setNote('')
        setMessage(
          `Đã cập nhật thành ${totalPoints > 0 ? '+' + totalPoints : totalPoints} điểm cho "${st?.full_name || 'học sinh'}".`
        )
      } else {
        // Thêm lượt chấm mới
        const { data, error } = await supabase
          .from('student_score_logs')
          .insert([
            {
              student_id: Number(selectedStudentId),
              criterion_id: Number(selectedCriterionId),
              score_date: scoreDate,
              quantity: qty,
              points_per_unit: criterion.points,
              graded_by: currentUser.id,
              note: note.trim() || null,
              created_at: new Date().toISOString(),
              request_id: crypto.randomUUID(),
            },
          ])
          .select()
          .single()

        if (error) throw error

        setLogs((prev) => [data, ...prev])
        setQuantity(1)
        setNote('')
        setMessage(
          `Đã ghi nhận ${totalPoints > 0 ? '+' + totalPoints : totalPoints} điểm cho "${st?.full_name || 'học sinh'}".`
        )
      }
    } catch (err) {
      setMessage('Không lưu được điểm: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsSaving(false)
    }
  }

  function getStudentName(id) {
    const st = students.find((s) => s.id === id)
    return st ? st.full_name : `HS #${id}`
  }

  function getCriterionName(id) {
    const cr = criteria.find((c) => c.id === id)
    return cr ? cr.criterion_name : `Tiêu chí #${id}`
  }

  if (loading) {
    return <div className="loading-box">Đang tải dữ liệu phân công...</div>
  }

  return (
    <section className="dashboard-content">
      <h2>
        Cổng chấm điểm Ban cán sự – Lớp {className}
        {assignedGroup ? ` (Phụ trách Tổ ${assignedGroup})` : ''}
      </h2>

      {message && <div className="status-banner">{message}</div>}

      {assignedGroup && (
        <>
          {/* Khung nhập / sửa điểm */}
          <div className="panel" style={{ marginBottom: '24px' }}>
            <h3>
              {editingLogId
                ? `✏️ Đang sửa lượt chấm điểm – Tổ ${assignedGroup}`
                : `📝 Ghi nhận điểm rèn luyện – Tổ ${assignedGroup}`}
            </h3>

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

                <input
                  type="text"
                  placeholder="Ghi chú (không bắt buộc)"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />

                <button type="submit" className="primary-btn" disabled={isSaving}>
                  {isSaving ? 'Đang lưu...' : editingLogId ? 'Cập nhật' : 'Lưu điểm'}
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

          {/* Lịch sử đã chấm */}
          <div className="panel">
            <h3>📊 Lịch sử chấm điểm gần đây ({logs.length})</h3>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Ngày</th>
                    <th>Học sinh</th>
                    <th>Tiêu chí</th>
                    <th>SL</th>
                    <th>Tổng điểm</th>
                    <th>Ghi chú</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.length === 0 ? (
                    <tr>
                      <td colSpan="7" className="empty-cell">
                        Chưa có lượt chấm điểm nào.
                      </td>
                    </tr>
                  ) : (
                    logs.map((log) => (
                      <tr key={log.id}>
                        <td>{log.score_date}</td>
                        <td><strong>{getStudentName(log.student_id)}</strong></td>
                        <td>{getCriterionName(log.criterion_id)}</td>
                        <td>{log.quantity}</td>
                        <td>
                          <span className={log.total_points >= 0 ? 'point-plus' : 'point-minus'}>
                            {log.total_points > 0 ? `+${log.total_points}` : log.total_points}
                          </span>
                        </td>
                        <td>{log.note || '—'}</td>
                        <td>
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
                        </td>
                      </tr>
                    ))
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