import { useEffect, useState } from 'react'

import { FilterSelect } from './FilterBar.jsx'
import { cityService } from '../../../services/cityService.js'

/**
 * 后台城市下拉框：从 /api/cities 加载启用城市，替代手输城市。
 *
 * @param {object} props
 * @param {string} props.value
 * @param {(city: string) => void} props.onChange
 * @param {string} [props.label]
 * @param {string} [props.className]
 * @param {boolean} [props.allowEmpty] 提供「全部」选项（空值表示不限城市）
 */
function CitySelect({ value, onChange, label = '城市', className = 'w-36', allowEmpty = false }) {
  const [cities, setCities] = useState([])

  useEffect(() => {
    let cancelled = false
    cityService
      .getCities({ limit: 300 })
      .then((data) => {
        if (cancelled) return
        const list = Array.isArray(data?.cities) ? data.cities : Array.isArray(data?.items) ? data.items : []
        setCities(list.filter((city) => city?.enabled === true && city?.name))
      })
      .catch(() => {
        // 城市列表加载失败时下拉为空，仅保留默认选项
      })
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <FilterSelect label={label} value={value ?? ''} onChange={(event) => onChange(event.target.value)} className={className}>
      {allowEmpty && <option value="">全部</option>}
      {cities.map((city) => (
        <option key={city.name} value={city.name}>{city.name}</option>
      ))}
    </FilterSelect>
  )
}

export default CitySelect
