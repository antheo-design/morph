import { useState } from 'react';
const useFlag = (start = false) => {
  const [on, setOn] = useState(start);
  return [on, () => setOn(!on)] as const;
};
export default useFlag;
export { useFlag as useSwitch };
