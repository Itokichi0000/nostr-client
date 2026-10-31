// 画像のファイルを import できるように（Metro が束ねる。値はアセットの番号か URL）
declare module "*.png" {
  const value: number;
  export default value;
}
