import { Link } from 'react-router-dom'
import { Empty } from '../components/ui'

export default function NotFound() {
  return (
    <div className="wrap page">
      <Empty
        title="页面不存在"
        desc="你访问的地址可能已被移除"
        action={
          <Link to="/" className="btn mt-14">
            返回首页
          </Link>
        }
      />
    </div>
  )
}
