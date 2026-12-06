// Disposable project source for the local deterministic Provider integration test.
export const javaFile='Backend.java';
export const pageFile='web/index.html';
export const backend=fixed=>`class Backend {
  static String status() { return "${fixed?'Validated':'Legacy'}"; }
  public static void main(String[] args) {
    if (!status().equals("Validated")) throw new AssertionError("status response");
  }
}
`;
export const frontend=fixed=>`<!doctype html><meta charset="utf-8">
<label>Todo item<input></label><ul></ul><script>
const input=document.querySelector('input');
input.onkeydown=event=>{
  if (event.key!=='${fixed?'Enter':'Escape'}') return;
  const item=document.createElement('li');
  item.textContent=input.value;
  document.querySelector('ul').append(item);
};
</script>
`;
