/**
 * แปลงข้อมูลเป็น JSON เพื่อฝังในแท็ก <script type="application/json"> ผ่าน set:html
 *
 * JSON.stringify ปกติไม่ escape `<` ถ้าข้อมูลมีข้อความ `</script>` (เช่นชื่อเกมที่แอดมินกรอก)
 * เบราว์เซอร์จะปิดแท็ก script ตรงนั้นแล้วอ่านที่เหลือเป็น HTML — หน้าพังหรือเกิด XSS ได้
 * จึงแทน `<`, `>`, `&` และตัวคั่นบรรทัด U+2028/2029 ด้วย \uXXXX ซึ่ง JSON.parse อ่านกลับได้ค่าเดิม
 */
export function jsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}
