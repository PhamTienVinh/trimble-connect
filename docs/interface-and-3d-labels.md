# Kế hoạch thiết kế lại giao diện và nhãn 3D

## Phiên 1 · Đối chiếu bản hiện tại

- [x] Xác định vì sao bảng thống kê mất chiều cao và cột cuối bị khuất trong panel hẹp.
- [x] Xác định các giới hạn khiến nhãn 3D chỉ còn vài cấu kiện. Bản 1.1.0 dùng phép chiếu xấp xỉ với khoảng cách tối thiểu theo kích thước sprite. Khi thiếu camera phù hợp, thuật toán chỉ giữ nhãn ưu tiên đầu tiên.

## Phiên 2 · Không gian làm việc và thống kê

- [x] Dùng cùng hệ màu, điều hướng và nút thao tác cho ba tab.
- [x] Gộp phạm vi thống kê thành ba lựa chọn rõ ràng. Dùng chung phạm vi và kết quả tìm kiếm cho bảng, tổng và Excel.
- [x] Hiện Thể tích, Diện tích và Khối lượng thành ba cột, mỗi cột xếp Gross và Net theo dòng. Chuyển thành thẻ ở panel hẹp.
- [x] Thu gọn nhóm mặc định. Chỉ tạo hàng khi mở nhóm, có phân trang cho nhóm lớn và giữ lựa chọn 3D khi đổi trang.

## Phiên 3 · Thu thập vị trí 3D

- [x] Giữ một bản ghi cho mỗi cặp model và runtime ID trong phạm vi. Yêu cầu bounding box theo lô và xác thực ID trả về.
- [x] Thử vị trí do Viewer trả về khi bounding box thiếu. Ghi riêng các đối tượng thiếu vị trí hoặc trường nhãn.
- [x] Dùng bộ nhớ đệm theo model và vô hiệu hóa khi quét lại. Bỏ phản hồi của lượt cũ sau khi đổi phạm vi hoặc cấu hình.

## Phiên 4 · Hai chế độ vẽ nhãn

- [x] Mặc định **Toàn bộ**, nạp dần nhãn có vị trí đến hết phạm vi mà không phụ thuộc camera.
- [x] Chế độ **Gọn theo góc nhìn** ưu tiên đối tượng đang chọn và giảm vùng va chạm. Khi thiếu dữ liệu camera để chiếu, hiển thị một tập ưu tiên hữu hạn và báo trạng thái.
- [x] Dùng ảnh nhãn gọn cho các mô hình lớn, cập nhật theo lô và giữ nguyên ID đang hiển thị để giảm tải khi xoay hoặc đổi trang.
- [x] Hiện số nhãn đã gắn, số đối tượng đã kiểm tra và lý do còn thiếu. Cho phép tạm dừng, tiếp tục, ẩn nhãn, tìm và chọn đối tượng từ danh sách.

## Phiên 5 · Kiểm thử và phát hành

- [x] Kiểm tra bảng ở 360 px và 730 px. Mở nhóm, tìm cấu kiện và chọn cả nhóm trong Chrome với Viewer giả lập. Kiểm tra số đếm Excel tự động.
- [x] Dùng Viewer giả lập kiểm tra hai model trùng runtime ID, dữ liệu tọa độ thiếu, bỏ phản hồi cũ và gắn đủ 167 nhãn có vị trí trên 168 đối tượng.
- [x] Chạy 7 kiểm thử tự động và build bản 1.2.0. Đối chiếu manifest với tài nguyên trong bản build.
- [ ] Xác nhận manifest 1.2.0 trên GitHub Pages sau khi đẩy main.
- [ ] Nghiệm thu bằng mô hình thật trên Trimble Connect. Đối chiếu số nhãn với số cấu kiện có hình học và đo độ trễ khi bật toàn bộ trong dự án lớn.

Chế độ Toàn bộ ưu tiên độ bao phủ. Khi nhiều tâm cấu kiện chiếu vào cùng vùng màn hình, chế độ Gọn giúp đọc từng nhãn. Tốc độ thực tế phụ thuộc số lượng texture, cấu hình máy và phản hồi API của Viewer.

## Phiên 2.5.0–2.5.2 · Đọc nhãn và nhận diện cấu kiện

- [x] Giữ chữ do Viewer vẽ. Thêm nền sáng hoặc tối theo màu chữ và cho phép tắt nền trong Thiết lập.
- [x] Tách vị trí chữ khỏi điểm neo. Gắn đầu đường dẫn với cả mã mô hình và runtime ID. Khi đổi độ nâng, chỉ vị trí chữ dịch chuyển.
- [x] Trong chế độ mặc định **Theo góc nhìn**, ưu tiên cấu kiện đang chọn và dành chỗ cho cả chữ lẫn đường dẫn. Giữ vị trí nhãn khi camera chỉ thay đổi nhẹ.
- [x] Trong Viewer của dự án, bấm tên trên mô hình để tô vàng đường dẫn và đầu neo. Bấm tên trong danh sách để chọn cấu kiện. Khi Viewer gửi nhiều mã nhãn cho cùng một lần bấm, panel cho chọn theo tên, mã và mô hình.
- [x] Trên mô hình PROPOSED NORTH PLANT PROJECT THONG KE.ifc, đối chiếu 3.136 cấu kiện, kiểm tra nhãn mặc định tắt, đường dẫn đến cấu kiện và phản hồi khi bấm tên. Lần kiểm tra trực tiếp bản 2.5.1 phát hiện nền đặc che chữ.
- [x] Bản 2.5.2 dùng nền bán trong suốt 30% và xuống dòng theo chiều rộng vùng xem. Kiểm thử trên Chrome giả lập ở panel 320, 550 và 840 px. Với 3.136 cấu kiện, chế độ Toàn bộ tạo đủ 3.136 cặp chữ và nền, truyền khoảng 1,49 MB, không mã hóa chữ thành ảnh.
- [x] Kiểm thử tắt giữa lúc nạp, đổi nền, khôi phục sau lỗi ghi một phần và giữ ghi chú riêng của dự án.
- [ ] Đối chiếu nền bán trong suốt bản 2.5.2 khi đọc tên ở chỗ nhiều dầm giao nhau và đo FPS khi xoay trên máy sử dụng thực tế.
